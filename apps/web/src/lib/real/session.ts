/**
 * A real tab between the visitor's wallet and the hosted seller, built from the same kit a developer
 * would use. The wallet makes one deposit. Every request after that is signed by a key made in this
 * browser, which holds no money and can sign for no more than is on the tab.
 */
import { builderSuffix, CONFAM_BUILDER_CODE } from "@confam/sdk/attribution";
import { type Buyer, type ClientChannelStorage, createBuyer, viemDepositSender } from "@confam/sdk/buyer";
import {
  type Account,
  type Address,
  createPublicClient,
  createWalletClient,
  custom,
  erc20Abi,
  type Hash,
  type Hex,
  type PublicClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";
import { depositLanded } from "./landed";
import { requestUrl, type SellerInfo, type TokenPath } from "./seller";
import { type Eip1193, refused } from "./wallet";

/** The builder code every transaction of the project carries, as an ERC-8021 data suffix. */
const BUILDER_SUFFIX = builderSuffix(CONFAM_BUILDER_CODE);
/**
 * How deep the approval and the deposit must each be before the next step. The wallet and the seller
 * read the chain through their own connections, and either can be a few blocks behind the other.
 */
const DEPOSIT_DEPTH = 5;
const REFUND_DEPTH = 2;
const PREFIX = "confam.tab.v1";

/** Kept from before the deposit until the tab is closed, so a reload cannot orphan the money on it. */
interface Saved {
  voucherKey: Hex;
}

const sessionKey = (payer: Address, token: TokenPath) => `${PREFIX}.${payer.toLowerCase()}.${token}`;

function read<T>(key: string): T | undefined {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}
function write(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing: the tab still works, it just cannot be picked up after a reload.
  }
}
function remove(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // As above.
  }
}

type TabRecord = NonNullable<Awaited<ReturnType<ClientChannelStorage["get"]>>>;

/** Where the x402 client keeps each tab's running total, so a reload does not lose it. */
function browserStorage(): ClientChannelStorage {
  const key = (channel: string) => `${PREFIX}.channel.${channel.toLowerCase()}`;
  return {
    get: async (channel) => read<TabRecord>(key(channel)),
    set: async (channel, context) => write(key(channel), context),
    delete: async (channel) => remove(key(channel)),
  };
}

/**
 * Whether this browser holds the signing key of a tab this wallet once opened. Only the chain can say
 * whether money is still on it, so this is the question to ask before asking the chain.
 */
export const hasSavedTab = (payer: Address, token: TokenPath): boolean =>
  read<Saved>(sessionKey(payer, token)) !== undefined;

export interface RealTab {
  /** Deposits from the wallet. Resolves with the deposit's hash, or nothing if the tab was already funded. */
  open(): Promise<Hash | undefined>;
  /** Pays for one request with a signature and returns what was bought. */
  buy(slug: string): Promise<Record<string, unknown>>;
  /**
   * What is on the tab and not yet claimed by the seller, read from the settlement contract. More
   * than zero before a tab is opened means an earlier visit left one open.
   */
  left(): Promise<bigint>;
  /** Asks the seller to return what was not spent. Resolves with the refund's hash. */
  close(): Promise<Hash | undefined>;
}

export interface RealTabOptions {
  provider: Eip1193;
  payer: Address;
  token: TokenPath;
  seller: SellerInfo;
  deposit: bigint;
}

export const clientFor = (provider: Eip1193): PublicClient =>
  createPublicClient({ chain: celo, transport: custom(provider) }) as PublicClient;

/** What the wallet holds: the dollars it would pay in, and CELO for the deposit's gas. */
export async function balances(provider: Eip1193, payer: Address, token: Address) {
  const client = clientFor(provider);
  const [dollars, gas] = await Promise.all([
    client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [payer] }),
    client.getBalance({ address: payer }),
  ]);
  return { dollars, gas };
}

export function realTab({ provider, payer, token, seller, deposit }: RealTabOptions): RealTab {
  const key = sessionKey(payer, token);
  const saved = read<Saved>(key) ?? { voucherKey: generatePrivateKey() };
  write(key, saved);

  const publicClient = clientFor(provider);
  const walletClient = createWalletClient({ account: payer, chain: celo, transport: custom(provider) });
  // The wallet never signs a voucher, but the x402 client wants a signer for the account that pays.
  const account = {
    address: payer,
    type: "json-rpc",
    signTypedData: (typed: Record<string, unknown>) =>
      // biome-ignore lint/suspicious/noExplicitAny: x402 passes loosely typed EIP-712 data.
      walletClient.signTypedData({ account: payer, ...typed } as any),
  } as unknown as Account;

  const sender = viemDepositSender({
    walletClient,
    publicClient,
    dataSuffix: BUILDER_SUFFIX,
    confirmations: DEPOSIT_DEPTH,
  });
  let deposited: Hash | undefined;
  let sending = false;
  const kit: Buyer = createBuyer({
    payer: account,
    voucherSigner: privateKeyToAccount(saved.voucherKey),
    publicClient,
    sender: {
      // One deposit per tab. If the seller has not seen it yet, the answer is to wait, not to pay twice.
      deposit: async (request) => {
        if (deposited) throw new Error("The seller has not seen the deposit yet.");
        sending = true;
        deposited = await sender.deposit(request);
        return deposited;
      },
    },
    collector: seller.collector,
    tabSize: deposit,
    maxTabSize: deposit,
    storage: browserStorage(),
  });
  const first = seller.menu[0]?.slug ?? "";

  return {
    async open() {
      try {
        await kit.openTab(requestUrl(token, first));
      } catch (error) {
        // Once the wallet was asked to send, an error is not proof that nothing was sent. The chain is.
        if (!sending || refused(error) || !(await depositLanded(() => this.left(), deposit))) throw error;
      } finally {
        sending = false;
      }
      return deposited;
    },
    async left() {
      const { deposited: escrow, claimed } = await kit.readTab(requestUrl(token, first));
      return escrow - claimed;
    },
    async buy(slug) {
      const response = await kit.fetch(requestUrl(token, slug));
      if (!response.ok) throw new Error(`The seller answered ${response.status}`);
      return (await response.json()) as Record<string, unknown>;
    },
    async close() {
      const refund = (await kit.closeTab(requestUrl(token, first))) as { transaction?: string };
      remove(key);
      if (!refund.transaction) return undefined;
      const hash = refund.transaction as Hash;
      // The seller sent the refund. Wait until the wallet's own connection has it, so the balance read
      // next is the one with the money back in it. If that takes too long the refund still happened.
      await publicClient
        .waitForTransactionReceipt({ hash, confirmations: REFUND_DEPTH, timeout: 30_000 })
        .catch(() => undefined);
      return hash;
    },
  };
}
