import { describe, expect, it } from "vitest";
import {
  initialTab,
  remaining,
  type TabAction,
  type TabState,
  tabReducer,
  uncollected,
} from "@/lib/tab-machine";

const run = (actions: TabAction[], from: TabState = initialTab) => actions.reduce(tabReducer, from);
const request = (price: bigint, path = "GET /v1/rate/ngn"): TabAction => ({
  type: "request",
  path,
  price,
  signature: "0xabc",
});
const open: TabAction[] = [{ type: "open" }, { type: "opened" }];

describe("tabReducer", () => {
  it("opens with the whole deposit held and nothing owed", () => {
    const state = run(open);
    expect(state.phase).toBe("running");
    expect(remaining(state)).toBe(2_000_000n);
    expect(uncollected(state)).toBe(0n);
  });

  it("adds each paid request to the running total and keeps the newest rows", () => {
    const state = run([...open, request(2_000n), request(5_000n, "POST /v1/lock")]);
    expect(state.owed).toBe(7_000n);
    expect(state.count).toBe(2);
    expect(state.requests.at(-1)).toMatchObject({ n: 2, path: "POST /v1/lock", price: 5_000n });
  });

  it("refuses a request that would take the tab past its deposit, and says why", () => {
    const state = run([...open, request(1_999_000n), request(2_000n)]);
    expect(state.owed).toBe(1_999_000n);
    expect(state.count).toBe(1);
    expect(state.phase).toBe("paused");
    expect(state.notice).toEqual({ tone: "error", code: "tab_full" });
  });

  it("will not collect less than Textile's one-dollar minimum", () => {
    const state = run([...open, request(420_000n), { type: "collect" }]);
    expect(state.phase).toBe("running");
    expect(state.notice).toEqual({ tone: "error", code: "below_minimum" });
  });

  it("will not collect when nothing is owed", () => {
    const state = run([...open, { type: "collect" }]);
    expect(state.notice).toEqual({ tone: "info", code: "nothing_to_collect" });
  });

  it("walks the collection through claim, settle, quote and payout", () => {
    let state = run([...open, request(1_200_000n), { type: "collect" }]);
    expect(state.phase).toBe("collecting");
    expect(state.step).toBe("claim");
    state = run(
      [
        { type: "step", step: "settle" },
        { type: "step", step: "quote" },
        { type: "step", step: "payout" },
      ],
      state,
    );
    expect(state.step).toBe("payout");

    state = tabReducer(state, { type: "paid", cngn: 1_734_357_963n, rate: 1_445_298_303n });
    expect(state.phase).toBe("paid");
    expect(uncollected(state)).toBe(0n);
    expect(state.lastPayout).toEqual({ usdt: 1_200_000n, cngn: 1_734_357_963n, rate: 1_445_298_303n });
    expect(remaining(state)).toBe(800_000n);
  });

  it("returns to running with the earnings untouched when the quote fails", () => {
    const state = run([...open, request(1_200_000n), { type: "collect" }, { type: "collect_failed" }]);
    expect(state.phase).toBe("running");
    expect(uncollected(state)).toBe(1_200_000n);
    expect(state.notice).toEqual({ tone: "error", code: "quote_failed" });
  });

  it("asks for a collection before closing a tab that still owes money", () => {
    const state = run([...open, request(1_200_000n), { type: "close" }]);
    expect(state.phase).toBe("running");
    expect(state.notice).toEqual({ tone: "info", code: "collect_first" });
  });

  it("closes a settled tab and refunds what was not spent", () => {
    const state = run([
      ...open,
      request(1_200_000n),
      { type: "collect" },
      { type: "paid", cngn: 1n, rate: 1n },
      { type: "close" },
    ]);
    expect(state.phase).toBe("closed");
    expect(state.refunded).toBe(800_000n);
  });

  it("keeps a notice on screen while the agent goes on paying, so it can be read", () => {
    const state = run([...open, request(420_000n), { type: "collect" }, request(2_000n), request(2_000n)]);
    expect(state.count).toBe(3);
    expect(state.notice).toEqual({ tone: "error", code: "below_minimum" });
  });

  it("clears a notice when it is dismissed or when the visitor's next action succeeds", () => {
    const refused = run([...open, request(420_000n), { type: "collect" }]);
    expect(tabReducer(refused, { type: "dismiss_notice" }).notice).toBeUndefined();
    expect(run([request(700_000n), { type: "collect" }], refused).notice).toBeUndefined();
    expect(tabReducer(refused, { type: "pause" }).notice).toBeUndefined();
  });

  it("ignores requests while the tab is not running", () => {
    expect(run([request(2_000n)]).count).toBe(0);
    expect(run([...open, { type: "pause" }, request(2_000n)]).count).toBe(0);
  });
});
