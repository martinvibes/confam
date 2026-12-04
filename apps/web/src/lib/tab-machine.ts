/**
 * The state of the tab shown in the live console.
 *
 * It follows the rules of a real Confam tab: requests add to a running total that can never pass the
 * deposit, a collection needs at least Textile's one-dollar minimum, and a failed quote leaves the
 * earnings where they are. Amounts are USD₮ base units (6 decimals).
 */

export type Phase = "idle" | "opening" | "running" | "paused" | "collecting" | "paid" | "closed";
export type CollectStep = "claim" | "settle" | "quote" | "payout";
export type NoticeCode =
  | "tab_full"
  | "below_minimum"
  | "nothing_to_collect"
  | "quote_failed"
  | "collect_first";

export interface Notice {
  tone: "error" | "info";
  code: NoticeCode;
}

export interface RequestRow {
  n: number;
  path: string;
  price: bigint;
  signature: string;
}

export interface TabState {
  phase: Phase;
  /** Dollars locked when the tab was opened. */
  deposit: bigint;
  /** Running total the buyer has signed for. */
  owed: bigint;
  /** Part of `owed` already paid out to the seller. */
  collected: bigint;
  /** Requests paid so far. */
  count: number;
  /** The most recent requests, oldest first. */
  requests: RequestRow[];
  step?: CollectStep;
  lastPayout?: { usdt: bigint; cngn: bigint; rate: bigint };
  refunded?: bigint;
  notice?: Notice;
}

export type TabAction =
  | { type: "open" }
  | { type: "opened" }
  | { type: "request"; path: string; price: bigint; signature: string }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "collect" }
  | { type: "step"; step: CollectStep }
  | { type: "paid"; cngn: bigint; rate: bigint }
  | { type: "collect_failed" }
  | { type: "close" }
  | { type: "dismiss_notice" }
  | { type: "reset" };

export const TAB_DEPOSIT = 2_000_000n;
/** Textile FX quotes from one dollar of notional. */
export const MINIMUM_COLLECTION = 1_000_000n;
const VISIBLE_ROWS = 6;

export const initialTab: TabState = {
  phase: "idle",
  deposit: TAB_DEPOSIT,
  owed: 0n,
  collected: 0n,
  count: 0,
  requests: [],
};

/** Earned by the seller and not yet paid out. */
export const uncollected = (state: TabState) => state.owed - state.collected;
/** Still available to spend on the tab. */
export const remaining = (state: TabState) => state.deposit - state.owed;
/** Share of the deposit that has been spent, from 0 to 1. */
export const usedFraction = (state: TabState) => Number((state.owed * 10_000n) / state.deposit) / 10_000;

const withNotice = (state: TabState, tone: Notice["tone"], code: NoticeCode): TabState => ({
  ...state,
  notice: { tone, code },
});
const clear = ({ notice: _notice, ...state }: TabState): TabState => state;

export function tabReducer(state: TabState, action: TabAction): TabState {
  switch (action.type) {
    case "open":
      return state.phase === "idle" || state.phase === "closed" ? { ...initialTab, phase: "opening" } : state;

    case "opened":
      return state.phase === "opening" ? { ...state, phase: "running" } : state;

    case "request": {
      if (state.phase !== "running") return state;
      if (state.owed + action.price > state.deposit) {
        return withNotice({ ...state, phase: "paused" }, "error", "tab_full");
      }
      const row = { n: state.count + 1, path: action.path, price: action.price, signature: action.signature };
      // A notice stays while the agent keeps paying. Only the visitor's own actions clear it.
      return {
        ...state,
        owed: state.owed + action.price,
        count: row.n,
        requests: [...state.requests, row].slice(-VISIBLE_ROWS),
      };
    }

    case "pause":
      return state.phase === "running" ? clear({ ...state, phase: "paused" }) : state;

    case "dismiss_notice":
      return clear(state);

    case "resume":
      if (state.phase !== "paused" && state.phase !== "paid") return state;
      return remaining(state) === 0n
        ? withNotice(state, "error", "tab_full")
        : clear({ ...state, phase: "running" });

    case "collect": {
      if (state.phase !== "running" && state.phase !== "paused" && state.phase !== "paid") return state;
      const due = uncollected(state);
      if (due === 0n) return withNotice(state, "info", "nothing_to_collect");
      if (due < MINIMUM_COLLECTION) return withNotice(state, "error", "below_minimum");
      return clear({ ...state, phase: "collecting", step: "claim" });
    }

    case "step":
      return state.phase === "collecting" ? { ...state, step: action.step } : state;

    case "paid": {
      if (state.phase !== "collecting") return state;
      const { step: _step, ...rest } = state;
      return {
        ...rest,
        phase: "paid",
        collected: state.owed,
        lastPayout: { usdt: uncollected(state), cngn: action.cngn, rate: action.rate },
      };
    }

    case "collect_failed": {
      if (state.phase !== "collecting") return state;
      const { step: _step, ...rest } = state;
      return withNotice({ ...rest, phase: "running" }, "error", "quote_failed");
    }

    case "close":
      if (state.phase === "idle" || state.phase === "opening" || state.phase === "collecting") return state;
      if (uncollected(state) > 0n) return withNotice(state, "info", "collect_first");
      return clear({ ...state, phase: "closed", refunded: remaining(state) });

    case "reset":
      return initialTab;
  }
}
