/** Keys, clients and bookkeeping shared by the demo scripts. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  builderSuffix,
  CONFAM_BUILDER_CODE,
  type ConfamDeployment,
  erc20Abi,
  readYourWritesHttp,
} from "@confam/sdk";
import {
  type Address,
  createPublicClient,
  createWalletClient,
  formatEther,
  formatUnits,
  type Hash,
  type Hex,
  type LocalAccount,
  type PublicClient,
  parseAbi,
  publicActions,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";

export const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  return value;
};
const key = (name: string): LocalAccount => privateKeyToAccount(env(name) as Hex);

/** A path named by an environment variable, or else a file in the repository's `deployments` folder. */
export const deploymentsPath = (variable: string, fallback: string): string =>
  process.env[variable] ?? fileURLToPath(new URL(`../../../deployments/${fallback}`, import.meta.url));

export const RPC = env("CELO_RPC_URL");
export const BUILDER_CODE = process.env.CONFAM_BUILDER_CODE ?? CONFAM_BUILDER_CODE;
/** The ERC-8021 suffix every transaction here carries. */
export const TAG = builderSuffix(BUILDER_CODE);
export const deployment = JSON.parse(
  readFileSync(deploymentsPath("CONFAM_DEPLOYMENT", "celo.json"), "utf8"),
) as ConfamDeployment;

/** Deploys the contracts and owns the demo seller's payout account. */
export const deployer = key("DEPLOYER_PRIVATE_KEY");
/** The settlement agent: the one agent wallet. Authorizes claims and sends every seller-side transaction. */
export const operator = key("SELLER_OPERATOR_PRIVATE_KEY");
export const buyer = key("BUYER_PRIVATE_KEY");
export const voucherSigner = key("VOUCHER_SIGNER_PRIVATE_KEY");

export const chain = { ...celo, rpcUrls: { default: { http: [RPC] } } };
/**
 * One transport for every client. A public RPC answers from several nodes that are not all at the
 * same block; sharing this one means a read never comes from before a transaction the run just sent.
 */
export const transport = readYourWritesHttp(RPC);
export const publicClient = createPublicClient({ chain, transport }) as PublicClient;
export const walletFor = (account: LocalAccount) =>
  createWalletClient({ account, chain, transport }).extend(publicActions);

/** Every transaction the run sent, in order. It ends up in the run record. */
export const transactions: { step: string; hash: string }[] = [];
export const record = (step: string, hash: string) => {
  transactions.push({ step, hash });
  console.log(`  ${step}: ${hash}`);
};

export const balanceOf = (token: Address, owner: Address) =>
  publicClient.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] });

async function confirm(step: string, hash: Hash) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${step} reverted: ${hash}`);
  record(step, hash);
}

/** Brings a wallet's CELO up to `wanted` from the deployer once it has fallen below half of that. */
export async function topUpGas(to: Address, wanted: bigint) {
  const held = await publicClient.getBalance({ address: to });
  if (held >= wanted / 2n) return;
  const value = wanted - held;
  const hash = await walletFor(deployer).sendTransaction({ to, value, data: TAG });
  await confirm(`${formatEther(value)} CELO for gas to ${to.slice(0, 8)}`, hash);
}

// No return value is declared, because USD₮ returns none.
const transferAbi = parseAbi(["function transfer(address to, uint256 amount)"]);

/** Sends a wallet only what it is short of, from the deployer. */
export async function topUpToken(
  to: Address,
  token: { address: Address; symbol: string; decimals: number },
  wanted: bigint,
) {
  const held = await balanceOf(token.address, to);
  if (held >= wanted) return;
  const amount = wanted - held;
  const available = await balanceOf(token.address, deployer.address);
  if (available < amount) {
    throw new Error(
      `The deployer holds ${formatUnits(available, token.decimals)} ${token.symbol} and the buyer needs ${formatUnits(amount, token.decimals)} more.`,
    );
  }
  const hash = await walletFor(deployer).writeContract({
    address: token.address,
    abi: transferAbi,
    functionName: "transfer",
    args: [to, amount],
    dataSuffix: TAG,
  });
  await confirm(`${formatUnits(amount, token.decimals)} ${token.symbol} to ${to.slice(0, 8)}`, hash);
}

/** Saves what a run did, with every transaction it sent, under `deployments/runs`. */
export function writeRunRecord(kind: "tab" | "settle", details: Record<string, unknown>): string {
  const at = new Date().toISOString();
  const directory = deploymentsPath("CONFAM_RUN_DIR", "runs");
  mkdirSync(directory, { recursive: true });
  const file = `${directory}/${at.replace(/[:.]/g, "-")}-${kind}.json`;
  const run = {
    kind,
    at,
    builderCode: BUILDER_CODE,
    agentWallet: operator.address,
    ...details,
    transactions,
  };
  writeFileSync(file, `${JSON.stringify(run, null, 2)}\n`);
  return file;
}
