/** The demo seller: takes dollars from agents, is paid in naira. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  celoAddresses,
  celoPaymentTokens,
  celoPayoutTokens,
  createFacilitator,
  createSeller,
  ensurePayoutAccount,
  formatRate,
  localFacilitatorClient,
  onlyPairs,
  type PayoutAccountConfig,
  routeFloorWad,
  type Seller,
  SettlementAgent,
  TextileClient,
  type TickReport,
  textileVenue,
  uniswapV3Venue,
  type Venue,
} from "@confam/sdk";
import { type Address, formatUnits, type Hex, stringToHex } from "viem";
import {
  chain,
  deployer,
  deployment,
  deploymentsPath,
  operator,
  publicClient,
  RPC,
  record,
  TAG,
  transport,
  walletFor,
} from "./context";

const { USDT, USDC } = celoPaymentTokens;
const CNGN = celoPayoutTokens.cNGN;
const NAIRA_LEG = { tokenIn: USDT.address, tokenOut: CNGN.address };
const DOLLAR_LEG = { tokenIn: USDC.address, tokenOut: USDT.address };

/** How far under the market the naira floor is set when the account is created. */
const FLOOR_DISCOUNT = 0.985;

/** The seller's saved configuration. Its two addresses are derived from exactly this. */
interface SellerFile {
  salt: Hex;
  config: Omit<PayoutAccountConfig, "routes"> & {
    routes: { tokenIn: Address; tokenOut: Address; minRateWad: string }[];
  };
  account?: Address;
  inbox?: Address;
}

export interface DemoSeller {
  account: Address;
  inbox: Address;
  recipient: Address;
  /** Naira per dollar on Textile right now. */
  marketRate: number;
  seller: Seller;
  agent: SettlementAgent;
}

/** Naira per dollar from Textile's free preview. */
async function nairaRate(): Promise<number> {
  const preview = await new TextileClient().preview({ ...sell(NAIRA_LEG), sellAmount: 1_000_000n });
  if (!preview) throw new Error("Textile has no naira rate right now, so a rate floor cannot be set.");
  return Number(preview.buyAmount) / 1e6;
}
const sell = (leg: { tokenIn: Address; tokenOut: Address }) => ({
  sellToken: leg.tokenIn,
  buyToken: leg.tokenOut,
});

/**
 * Reads the seller's configuration, or writes it on the first run.
 *
 * It is saved because the account's address commits to every field, the floor included. A rerun that
 * recomputed the floor from a moved market would otherwise land on a new, empty account.
 */
function sellerFile(path: string, marketRate: number): SellerFile {
  if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8")) as SellerFile;
  const nairaFloor = routeFloorWad(String(Math.floor(marketRate * FLOOR_DISCOUNT)), USDT, CNGN);
  return {
    salt: stringToHex("confam-demo-seller", { size: 32 }),
    config: {
      owner: deployer.address,
      operator: operator.address,
      recipient: (process.env.SELLER_RECIPIENT ?? deployer.address) as Address,
      payoutToken: CNGN.address,
      bridgeToken: USDT.address,
      routes: [
        // The most a stolen operator key could cost the seller is the gap between market and floor.
        { ...NAIRA_LEG, minRateWad: nairaFloor.toString() },
        { ...DOLLAR_LEG, minRateWad: routeFloorWad("0.995", USDC, USDT).toString() },
      ],
    },
  };
}

/** Where each leg may trade: the pool for the dollar swap, and Textile for the naira. */
function venues(): Venue[] {
  const pool = uniswapV3Venue({
    publicClient,
    router: celoAddresses.uniswapRouter,
    quoter: celoAddresses.uniswapQuoter,
    fee: 100,
  });
  const apiKey = process.env.TEXTILE_API_KEY;
  if (!apiKey) return [pool];
  const textile = onlyPairs(textileVenue({ client: new TextileClient({ apiKey }) }), [NAIRA_LEG]);
  // Without POOL_PAYOUT the naira leg is Textile or nothing: no quote means the dollars are held.
  return [textile, process.env.POOL_PAYOUT === "1" ? pool : onlyPairs(pool, [DOLLAR_LEG])];
}

/** Creates the demo seller's payout account and inbox if needed, and wires its server side and agent. */
export async function openDemoSeller(): Promise<DemoSeller> {
  const marketRate = await nairaRate();
  const path = deploymentsPath("CONFAM_SELLER", "demo-seller.json");
  const file = sellerFile(path, marketRate);
  const config: PayoutAccountConfig = {
    ...file.config,
    routes: file.config.routes.map((route) => ({ ...route, minRateWad: BigInt(route.minRateWad) })),
  };

  const created = await ensurePayoutAccount({
    publicClient,
    walletClient: walletFor(deployer),
    factory: deployment.payoutAccountFactory,
    config,
    salt: file.salt,
    dataSuffix: TAG,
  });
  if (created.hash) record("create payout account and inbox", created.hash);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `${JSON.stringify({ ...file, account: created.account, inbox: created.inbox }, null, 2)}\n`,
  );

  const nairaFloor = config.routes[0]?.minRateWad ?? 0n;
  console.log(`  payout account ${created.account}`);
  console.log(`  inbox          ${created.inbox}`);
  console.log(`  recipient      ${config.recipient}`);
  console.log(`  market ₦${marketRate.toFixed(2)} per dollar, floor ₦${formatRate(nairaFloor)}`);

  // The agent's own key relays the claims, so everything the seller side sends comes from one wallet.
  const facilitator = localFacilitatorClient(
    createFacilitator({ account: operator, chain, rpcUrl: RPC, transport, dataSuffix: TAG }),
  );
  const seller = await createSeller({
    inbox: created.inbox,
    operator,
    facilitator,
    publicClient,
    tokens: [USDT, USDC],
  });
  const agent = new SettlementAgent({
    channelManagers: seller.channelManagers,
    payoutAccount: created.account,
    publicClient,
    operatorWallet: walletFor(operator),
    venues: venues(),
    dataSuffix: TAG,
  });
  return {
    account: created.account,
    inbox: created.inbox,
    recipient: config.recipient,
    marketRate,
    seller,
    agent,
  };
}

const usd = (amount: bigint) => formatUnits(amount, 6);
const tries = (attempts: number) => (attempts > 1 ? `, accepted on attempt ${attempts}` : "");

/** Prints what a tick of the settlement agent did and adds its transactions to the run record. */
export function reportTick(report: TickReport) {
  for (const claim of report.claims) record(`claim ${claim.vouchers} voucher(s)`, claim.transaction);
  if (report.collectTransaction) record("collect into the payout account", report.collectTransaction);
  for (const swap of report.exchanges) {
    record(
      `exchange ${usd(swap.spent)} USDC for ${usd(swap.received)} USDT on ${swap.venue}${tries(swap.attempts)}`,
      swap.transaction,
    );
  }
  for (const paid of report.payouts) {
    record(
      `pay out ${usd(paid.spent)} USDT as ₦${usd(paid.received)} on ${paid.venue}${tries(paid.attempts)}`,
      paid.transaction,
    );
  }
  for (const hold of report.holds)
    console.log(`  held ${usd(hold.balance)} of ${hold.token}: ${hold.reason}`);
  for (const warning of report.warnings) console.log(`  warning: ${warning.split("\n")[0]}`);
}

/** The part of a tick that belongs in a run record. */
export function tickSummary(report: TickReport) {
  return {
    exchanges: report.exchanges.map((e) => ({
      venue: e.venue,
      usdc: usd(e.spent),
      usdt: usd(e.received),
      attempts: e.attempts,
    })),
    payouts: report.payouts.map((p) => ({
      venue: p.venue,
      usdt: usd(p.spent),
      cngn: usd(p.received),
      attempts: p.attempts,
    })),
    holds: report.holds.map((h) => ({ token: h.token, balance: usd(h.balance), reason: h.reason })),
    warnings: report.warnings.map((warning) => warning.split("\n")[0]),
  };
}
