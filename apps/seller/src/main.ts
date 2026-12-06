/**
 * The hosted demo seller.
 *
 * It sells live exchange rates a few cents at a time on x402 `batch-settlement` tabs, and runs the
 * seller's settlement agent: claim what buyers owe, swap it to the dollar that has a naira market,
 * sell it on Textile FX and send the naira to the seller.
 *
 * It holds one key, the agent's. That key can claim, convert above the seller's floor and refund. It
 * cannot change where the money goes; only the payout account's owner can, and that key is not here.
 */
import {
  builderSuffix,
  CELO_CHAIN_ID,
  CELO_NETWORK,
  CONFAM_BUILDER_CODE,
  cached,
  celoAddresses,
  celoPaymentTokens,
  celoPayoutTokens,
  createFacilitator,
  createSeller,
  localFacilitatorClient,
  onlyPairs,
  payoutAccountAbi,
  readYourWritesHttp,
  SettlementAgent,
  TextileClient,
  textileVenue,
  uniswapV3Venue,
} from "@confam/sdk";
import { serve } from "@hono/node-server";
import { FileChannelStorage } from "@x402/evm/batch-settlement/server/file-storage";
import { paymentMiddlewareFromHTTPServer, x402HTTPResourceServer } from "@x402/hono";
import {
  type Address,
  createPublicClient,
  createWalletClient,
  formatEther,
  type Hex,
  type PublicClient,
  parseEther,
  publicActions,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";
import agentFile from "../../../deployments/agent.json" with { type: "json" };
import deployment from "../../../deployments/celo.json" with { type: "json" };
import sellerFile from "../../../deployments/demo-seller.json" with { type: "json" };
import { createApp } from "./app";
import { claimable } from "./claimable";
import { menu, readRates } from "./menu";
import { rateLimiter } from "./rate-limit";
import { createSettler } from "./settlement";

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
};

const RPC = process.env.CELO_RPC_URL ?? "https://forno.celo.org";
const PORT = Number(process.env.PORT ?? 3220);
/** Where open tabs are kept. On Railway this is the attached volume, so a restart loses no voucher. */
const DATA_DIR = process.env.DATA_DIR ?? process.env.RAILWAY_VOLUME_MOUNT_PATH ?? ".data";
const ORIGINS = (process.env.ALLOWED_ORIGINS ?? "*").split(",").map((origin) => origin.trim());
/** Below this the agent might not finish a settlement and the refund after it, so no new tab is invited. */
const MINIMUM_GAS = parseEther(process.env.MINIMUM_GAS_CELO ?? "0.35");
/** Textile FX quotes from one dollar of notional. */
const MINIMUM_PAYOUT = 1_000_000n;
/** How long a buyer waits to take back a deposit without the seller's signature. */
const WITHDRAW_DELAY_SECONDS = 3_600;
/** How often the agent settles on its own, well inside the withdrawal delay. */
const SWEEP_MS = 15 * 60_000;
const MINUTE = 60_000;

const { USDT, USDC } = celoPaymentTokens;
const CNGN = celoPayoutTokens.cNGN;
/** The tokens a tab can be in, by the name each has in a path. */
const PAY_IN = [
  { path: "usdc", symbol: "USDC", token: USDC },
  { path: "usdt", symbol: "USDT", token: USDT },
] as const;

async function main() {
  const operator = privateKeyToAccount(required("SELLER_OPERATOR_PRIVATE_KEY") as Hex);
  const textileKey = required("TEXTILE_API_KEY");
  const tag = builderSuffix(process.env.CONFAM_BUILDER_CODE ?? CONFAM_BUILDER_CODE);
  const payoutAccount = sellerFile.account as Address;
  const inbox = sellerFile.inbox as Address;

  // One transport for every client, so a read never comes from before a transaction this process sent.
  const chain = { ...celo, rpcUrls: { default: { http: [RPC] } } };
  const transport = readYourWritesHttp(RPC);
  const publicClient = createPublicClient({ chain, transport }) as PublicClient;
  const operatorWallet = createWalletClient({ account: operator, chain, transport }).extend(publicActions);

  const accountOperator = await publicClient.readContract({
    address: payoutAccount,
    abi: payoutAccountAbi,
    functionName: "operator",
  });
  if (accountOperator.toLowerCase() !== operator.address.toLowerCase()) {
    throw new Error(`The key given is not the operator of payout account ${payoutAccount}.`);
  }

  const facilitator = localFacilitatorClient(
    createFacilitator({ account: operator, chain, rpcUrl: RPC, transport, dataSuffix: tag }),
  );
  const seller = await createSeller({
    inbox,
    operator,
    facilitator,
    publicClient,
    tokens: [USDT, USDC],
    withdrawDelaySeconds: WITHDRAW_DELAY_SECONDS,
    storage: new FileChannelStorage({ directory: DATA_DIR }),
  });

  const naira = { tokenIn: USDT.address, tokenOut: CNGN.address };
  const dollars = { tokenIn: USDC.address, tokenOut: USDT.address };
  const pool = uniswapV3Venue({
    publicClient,
    router: celoAddresses.uniswapRouter,
    quoter: celoAddresses.uniswapQuoter,
    fee: 100,
  });
  const agent = new SettlementAgent({
    channelManagers: seller.channelManagers,
    payoutAccount,
    publicClient,
    operatorWallet,
    // The naira leg is Textile or nothing: without a quote the dollars are held, never dumped in a pool.
    venues: [
      onlyPairs(textileVenue({ client: new TextileClient({ apiKey: textileKey }) }), [naira]),
      onlyPairs(pool, [dollars]),
    ],
    dataSuffix: tag,
  });

  const textile = new TextileClient();
  const items = menu(
    cached(
      () => readRates(textile),
      () => 15_000,
    ),
  );
  const routes = Object.fromEntries(
    PAY_IN.flatMap(({ path, token }) =>
      items.map((entry) => [
        `GET /tab/${path}/${entry.slug}`,
        {
          accepts: [seller.accept(entry.price, token)],
          description: entry.item,
          mimeType: "application/json",
        },
      ]),
    ),
  );
  const httpServer = new x402HTTPResourceServer(seller.resourceServer, routes);
  await httpServer.initialize();

  const gas = cached(
    () => publicClient.getBalance({ address: operator.address }),
    () => 20_000,
  );
  const settler = createSettler({
    claimable: () => claimable(seller.scheme.getStorage()),
    tick: async () => {
      const held = await publicClient.getBalance({ address: operator.address });
      if (held < MINIMUM_GAS / 2n) {
        throw new Error("The settlement agent is short of gas. Nothing is lost; it settles once topped up.");
      }
      return agent.tick();
    },
    minimum: MINIMUM_PAYOUT,
  });
  const logged = async (why: string, run: () => ReturnType<typeof settler.request>) => {
    const settlement = await run();
    const sent = settlement.receipt?.transactions ?? [];
    if (sent.length > 0) {
      console.log(`${why}: ${sent.map(({ step, hash }) => `${step} ${hash}`).join(", ")}`);
    }
    for (const warning of settlement.receipt?.warnings ?? []) console.warn(`${why}: ${warning}`);
    return settlement;
  };

  const app = createApp({
    info: async () => {
      const ready = (await gas()) >= MINIMUM_GAS;
      return {
        chainId: CELO_CHAIN_ID,
        network: CELO_NETWORK,
        agent: operator.address,
        agentId: agentFile.agentId,
        settlement: celoAddresses.settlement,
        collector: deployment.walletDepositCollector,
        inbox,
        payoutAccount,
        recipient: sellerFile.config.recipient,
        payoutToken: CNGN.symbol,
        tokens: PAY_IN.map(({ path, symbol, token }) => ({ path, symbol, address: token.address })),
        menu: items.map(({ slug, item, price }) => ({ slug, item, price: price.toString() })),
        minimumPayout: MINIMUM_PAYOUT.toString(),
        withdrawDelaySeconds: WITHDRAW_DELAY_SECONDS,
        ready,
        ...(ready ? {} : { reason: "low_gas" }),
      };
    },
    paid: paymentMiddlewareFromHTTPServer(httpServer, undefined, undefined, false),
    menu: items,
    tokens: PAY_IN.map(({ path }) => path),
    settle: () => logged("settle", settler.request),
    origins: ORIGINS.includes("*") ? "*" : ORIGINS,
    limits: {
      settle: rateLimiter({ limit: 6, windowMs: MINUTE }),
      requests: rateLimiter({ limit: 240, windowMs: MINUTE }),
    },
  });

  const server = serve({ fetch: app.fetch, port: PORT, hostname: "0.0.0.0" });
  console.log(`Confam seller on port ${PORT}`);
  console.log(`  agent          ${operator.address}, ${formatEther(await gas())} CELO for gas`);
  console.log(`  payout account ${payoutAccount}`);
  console.log(`  inbox          ${inbox}`);
  console.log(`  tabs kept in   ${DATA_DIR}`);

  // The timer settles whatever is left, however small: a tab closed before it was paid out leaves its
  // earnings claimed and waiting. It runs once at the start too, for anything left while this was down.
  const sweepNow = () =>
    logged("sweep", settler.sweep).catch((error) => console.warn(`sweep: ${String(error).split("\n")[0]}`));
  const sweep = setInterval(sweepNow, SWEEP_MS);
  void sweepNow();
  const stop = () => {
    clearInterval(sweep);
    server.close(() => process.exit(0));
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message.split("\n")[0] : error);
  process.exit(1);
});
