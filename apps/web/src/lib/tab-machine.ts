/**
 * The state of the tab a visitor runs on the page.
 *
 * It follows the rules of a real Confam tab: the deposit leaves the agent's wallet once, requests add
 * to a running total that can never pass the deposit, a payout needs at least Textile's one-dollar
 * minimum, a failed quote leaves the earnings where they are, and closing returns what was not spent.
 * Dollar amounts are base units with 6 decimals, whichever dollar the agent pays in.
 */
import { type PayInId, type PayOutId, payIn } from "./currencies";

export type Phase = "idle" | "opening" | "open" | "working" | "paying" | "closing" | "closed";
/** What the seller's agent is doing during a payout. `swap` is skipped when the agent paid in USDT. */
export type PayStep = "claim" | "swap" | "sell";
/** The next thing for the visitor to do. */
export type Stage = "open" | "work" | "pay" | "close" | "done";
export type NoticeCode =
  | "tab_full"
  | "below_minimum"
  | "nothing_owed"
  | "no_rate"
  | "pay_first"
  // The rest can only happen with real money, where a wallet, a network and a chain are involved.
  | "wallet_refused"
  | "open_failed"
  | "request_failed"
  | "settle_failed"
  | "held"
  | "close_failed";
/** `practice` runs in the page. `real` moves the visitor's own dollars on Celo mainnet. */
export type Mode = "practice" | "real";
/** A transaction a real tab sent: the deposit from the visitor's wallet, the rest from the seller's agent. */
export type ReceiptStep = "deposit" | "claim" | "collect" | "exchange" | "payout" | "refund";
export interface Receipt {
  step: ReceiptStep;
  hash: string;
}

export interface Notice {
  tone: "error" | "info";
  code: NoticeCode;
}

/** One paid request, as printed on the tab. */
export interface Line {
  n: number;
  item: string;
  price: bigint;
  signature: string;
}

export interface TabState {
  mode: Mode;
  phase: Phase;
  payIn: PayInId;
  payOut: PayOutId;
  /** What the agent's wallet holds, in the token it pays in. */
  wallet: bigint;
  /** Dollars put on the tab when it was opened. */
  deposit: bigint;
  /** Running total the agent has signed for. */
  owed: bigint;
  /** Part of `owed` already paid out to the seller. */
  collected: bigint;
  /** Requests paid so far. */
  count: number;
  /** The most recent requests, oldest first. */
  lines: Line[];
  step?: PayStep;
  /** Everything the seller has received on this tab, in base units of the payout token. */
  received: bigint;
  lastPayout?: { usd: bigint; local: bigint; perDollar: bigint };
  refunded?: bigint;
  /** Transactions sent so far: by the agent's wallet, and by the seller's settlement agent. */
  transactions: { buyer: number; seller: number };
  /** With real money: every transaction sent, in order, to link to. */
  receipts: Receipt[];
  notice?: Notice;
}

export type TabAction =
  | { type: "mode"; mode: Mode; deposit?: bigint }
  | { type: "wallet"; balance: bigint }
  | { type: "choose_pay_in"; token: PayInId }
  | { type: "choose_pay_out"; currency: PayOutId }
  | { type: "open" }
  | { type: "opened"; hash?: string }
  | { type: "open_failed"; code: "wallet_refused" | "open_failed" }
  | { type: "work" }
  | { type: "request"; item: string; price: bigint; signature: string }
  | { type: "rest" }
  | { type: "work_failed" }
  | { type: "pay" }
  | { type: "step"; step: PayStep }
  | { type: "paid"; local: bigint; perDollar: bigint; sent?: Receipt[] }
  | { type: "pay_held"; sent: Receipt[] }
  | { type: "pay_failed"; code?: "no_rate" | "settle_failed" }
  | { type: "close" }
  | { type: "closed"; hash?: string }
  | { type: "close_failed" }
  | { type: "dismiss_notice" };

export const WALLET_START = 5_000_000n;
export const TAB_DEPOSIT = 3_000_000n;
/** Textile FX quotes from one dollar of notional. */
export const MINIMUM_PAYOUT = 1_000_000n;
const VISIBLE_LINES = 6;

export const initialTab: TabState = {
  mode: "practice",
  phase: "idle",
  payIn: "USDC",
  payOut: "cNGN",
  wallet: WALLET_START,
  deposit: TAB_DEPOSIT,
  owed: 0n,
  collected: 0n,
  count: 0,
  lines: [],
  received: 0n,
  transactions: { buyer: 0, seller: 0 },
  receipts: [],
};

/** Earned by the seller and not yet paid out. */
export const unpaid = (state: TabState) => state.owed - state.collected;
/** Still available to spend on the tab. */
export const remaining = (state: TabState) => state.deposit - state.owed;
/** Whether the tab exists onchain: opened and not yet closed. */
export const isOpen = (state: TabState) =>
  state.phase === "open" ||
  state.phase === "working" ||
  state.phase === "paying" ||
  state.phase === "closing";

/** The three things on screen: the agent's wallet, the tab between them, the seller's wallet. */
export type Part = "agent" | "slip" | "seller";

/** Which part is changing right now, so a small screen can bring it into view. */
export function spotlight(state: TabState): Part | undefined {
  switch (state.phase) {
    case "opening":
    case "working":
      return "slip";
    case "paying":
      return "seller";
    case "closing":
      return "agent";
    default:
      return undefined;
  }
}

export function stageOf(state: TabState): Stage {
  if (state.phase === "idle" || state.phase === "opening") return "open";
  if (state.phase === "closed") return "done";
  if (state.phase === "closing") return "close";
  if (state.phase === "paying" || unpaid(state) >= MINIMUM_PAYOUT) return "pay";
  return unpaid(state) === 0n && state.collected > 0n ? "close" : "work";
}

const withNotice = (state: TabState, tone: Notice["tone"], code: NoticeCode): TabState => ({
  ...state,
  notice: { tone, code },
});
const clear = ({ notice: _notice, ...state }: TabState): TabState => state;
/** A new tab with the same choices. With real money the wallet and the deposit are not the page's to reset. */
const fresh = (state: TabState): TabState => ({
  ...initialTab,
  payIn: state.payIn,
  payOut: state.payOut,
  ...(state.mode === "real" ? { mode: state.mode, wallet: state.wallet, deposit: state.deposit } : {}),
});
const settled = (state: TabState) => state.phase === "idle" || state.phase === "closed";

export function tabReducer(state: TabState, action: TabAction): TabState {
  switch (action.type) {
    // Practice and real money never mix on one tab, so the mode only changes between tabs.
    case "mode":
      if (!settled(state)) return state;
      // Already on real money: the only news can be the deposit, once the seller's menu is read.
      if (action.mode === state.mode) {
        return action.mode === "real" && action.deposit !== undefined && action.deposit !== state.deposit
          ? { ...state, deposit: action.deposit }
          : state;
      }
      return action.mode === "practice"
        ? { ...initialTab, payIn: state.payIn, payOut: state.payOut }
        : // The demo seller is paid in naira, and the wallet is empty until one is connected.
          {
            ...initialTab,
            mode: "real",
            payIn: state.payIn === "USAT" ? "USDC" : state.payIn,
            payOut: "cNGN",
            wallet: 0n,
            deposit: action.deposit ?? state.deposit,
          };

    // What the connected wallet holds, read from the chain.
    case "wallet":
      return state.mode === "real" ? { ...state, wallet: action.balance } : state;

    // A tab is in one token, so both sides are chosen before it opens. Choosing after it has closed
    // starts over.
    case "choose_pay_in":
      if (state.phase !== "idle" && state.phase !== "closed") return state;
      return { ...fresh(state), payIn: action.token };

    case "choose_pay_out":
      if (state.phase !== "idle" && state.phase !== "closed") return state;
      return { ...fresh(state), payOut: action.currency };

    case "open":
      return state.phase === "idle" || state.phase === "closed"
        ? { ...fresh(state), phase: "opening" }
        : state;

    case "opened":
      if (state.phase !== "opening") return state;
      return {
        ...state,
        phase: "open",
        wallet: state.wallet - state.deposit,
        transactions: { ...state.transactions, buyer: state.transactions.buyer + 1 },
        receipts: action.hash ? [...state.receipts, { step: "deposit", hash: action.hash }] : state.receipts,
      };

    case "open_failed":
      if (state.phase !== "opening") return state;
      return withNotice(
        { ...state, phase: "idle" },
        action.code === "wallet_refused" ? "info" : "error",
        action.code,
      );

    case "work":
      if (state.phase !== "open") return state;
      return remaining(state) === 0n
        ? withNotice(state, "info", "tab_full")
        : clear({ ...state, phase: "working" });

    case "request": {
      if (state.phase !== "working") return state;
      if (state.owed + action.price > state.deposit) {
        return withNotice({ ...state, phase: "open" }, "info", "tab_full");
      }
      const line = {
        n: state.count + 1,
        item: action.item,
        price: action.price,
        signature: action.signature,
      };
      return {
        ...state,
        owed: state.owed + action.price,
        count: line.n,
        lines: [...state.lines, line].slice(-VISIBLE_LINES),
      };
    }

    case "rest":
      return state.phase === "working" ? { ...state, phase: "open" } : state;

    case "work_failed":
      return state.phase === "working"
        ? withNotice({ ...state, phase: "open" }, "error", "request_failed")
        : state;

    case "pay": {
      if (state.phase !== "open") return state;
      const due = unpaid(state);
      if (due === 0n) return withNotice(state, "info", "nothing_owed");
      if (due < MINIMUM_PAYOUT) return withNotice(state, "error", "below_minimum");
      return clear({ ...state, phase: "paying", step: "claim" });
    }

    case "step":
      return state.phase === "paying" ? { ...state, step: action.step } : state;

    case "paid": {
      if (state.phase !== "paying") return state;
      const { step: _step, ...rest } = state;
      // Claim, collect and pay out, plus an exchange when the agent paid in a dollar other than USDT.
      const sent = action.sent?.length ?? (payIn(state.payIn).bridge ? 3 : 4);
      return {
        ...rest,
        phase: "open",
        collected: state.owed,
        received: state.received + action.local,
        lastPayout: { usd: unpaid(state), local: action.local, perDollar: action.perDollar },
        transactions: { ...state.transactions, seller: state.transactions.seller + sent },
        receipts: [...state.receipts, ...(action.sent ?? [])],
      };
    }

    // The agent claimed the dollars but no venue would price them just now. They wait in the seller's
    // account and go out on the agent's next run, so this tab has nothing left to pay.
    case "pay_held": {
      if (state.phase !== "paying") return state;
      const { step: _step, ...rest } = state;
      return withNotice(
        {
          ...rest,
          phase: "open",
          collected: state.owed,
          transactions: { ...state.transactions, seller: state.transactions.seller + action.sent.length },
          receipts: [...state.receipts, ...action.sent],
        },
        "info",
        "held",
      );
    }

    case "pay_failed": {
      if (state.phase !== "paying") return state;
      const { step: _step, ...rest } = state;
      return withNotice({ ...rest, phase: "open" }, "error", action.code ?? "no_rate");
    }

    case "close":
      if (state.phase !== "open") return state;
      if (unpaid(state) > 0n) return withNotice(state, "info", "pay_first");
      return clear({ ...state, phase: "closing" });

    case "closed": {
      if (state.phase !== "closing") return state;
      const refund = remaining(state);
      return {
        ...state,
        phase: "closed",
        refunded: refund,
        wallet: state.wallet + refund,
        // The refund is one transaction, sent for the seller once it has signed off on the total.
        transactions: { ...state.transactions, seller: state.transactions.seller + 1 },
        receipts: action.hash ? [...state.receipts, { step: "refund", hash: action.hash }] : state.receipts,
      };
    }

    case "close_failed":
      return state.phase === "closing"
        ? withNotice({ ...state, phase: "open" }, "error", "close_failed")
        : state;

    case "dismiss_notice":
      return clear(state);
  }
}

/** What a real tab holds until the seller's menu says otherwise: eight requests and a little spare. */
export const REAL_DEPOSIT = 1_200_000n;

/** How the page starts: on real money, before a wallet is connected or the seller's menu is read. */
export const realTab: TabState = tabReducer(initialTab, {
  type: "mode",
  mode: "real",
  deposit: REAL_DEPOSIT,
});
