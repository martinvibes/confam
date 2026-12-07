import { describe, expect, it } from "vitest";
import {
  initialTab,
  MINIMUM_PAYOUT,
  realTab,
  remaining,
  spotlight,
  stageOf,
  TAB_DEPOSIT,
  type TabAction,
  type TabState,
  tabReducer,
  unpaid,
  WALLET_START,
} from "@/lib/tab-machine";

const run = (actions: TabAction[], from: TabState = initialTab) => actions.reduce(tabReducer, from);
const request = (price: bigint, item = "Exchange rate, right now"): TabAction => ({
  type: "request",
  item,
  price,
  signature: "0xabc",
});
const open: TabAction[] = [{ type: "open" }, { type: "opened" }];
/** The agent works: a burst of requests, then it rests. */
const work = (...prices: bigint[]): TabAction[] => [
  { type: "work" },
  ...prices.map((price) => request(price)),
  { type: "rest" },
];
const NAIRA_PER_DOLLAR = 1_450_000_000n;
const paid: TabAction = { type: "paid", local: 1_595_000_000n, perDollar: NAIRA_PER_DOLLAR };

describe("opening a tab", () => {
  it("moves the deposit from the agent's wallet onto the tab, in one transaction", () => {
    const state = run(open);
    expect(state.phase).toBe("open");
    expect(state.wallet).toBe(WALLET_START - TAB_DEPOSIT);
    expect(remaining(state)).toBe(TAB_DEPOSIT);
    expect(unpaid(state)).toBe(0n);
    expect(state.transactions).toEqual({ buyer: 1, seller: 0 });
  });

  it("keeps the chosen tokens when a closed tab is opened again", () => {
    const state = run([
      { type: "choose_pay_in", token: "USDT" },
      { type: "choose_pay_out", currency: "IDRX" },
      ...open,
      { type: "close" },
      { type: "closed" },
      { type: "open" },
    ]);
    expect(state).toMatchObject({ phase: "opening", payIn: "USDT", payOut: "IDRX", owed: 0n, count: 0 });
  });
});

describe("choosing tokens", () => {
  it("lets the visitor choose both sides before a tab is open", () => {
    const state = run([
      { type: "choose_pay_in", token: "USAT" },
      { type: "choose_pay_out", currency: "wARS" },
    ]);
    expect(state).toMatchObject({ payIn: "USAT", payOut: "wARS", phase: "idle" });
  });

  it("does not change tokens while a tab is open, because a tab is in one token", () => {
    const state = run([
      ...open,
      { type: "choose_pay_in", token: "USDT" },
      { type: "choose_pay_out", currency: "wBRL" },
    ]);
    expect(state).toMatchObject({ payIn: initialTab.payIn, payOut: initialTab.payOut, phase: "open" });
  });

  it("starts a fresh tab when a token is changed after closing", () => {
    const closed = run([...open, ...work(500_000n), { type: "close" }]);
    const state = run([{ type: "choose_pay_out", currency: "IDRX" }], { ...closed, phase: "closed" });
    expect(state).toMatchObject({ phase: "idle", payOut: "IDRX", owed: 0n, lines: [] });
  });
});

describe("the agent working", () => {
  it("adds each paid request to the running total without a transaction", () => {
    const state = run([...open, ...work(50_000n, 100_000n)]);
    expect(state.phase).toBe("open");
    expect(state.owed).toBe(150_000n);
    expect(state.count).toBe(2);
    expect(state.lines.at(-1)).toMatchObject({ n: 2, price: 100_000n });
    expect(state.transactions).toEqual({ buyer: 1, seller: 0 });
  });

  it("keeps only the newest lines on the slip and still counts them all", () => {
    const state = run([...open, ...work(...Array.from({ length: 12 }, () => 10_000n))]);
    expect(state.count).toBe(12);
    expect(state.lines.length).toBeLessThan(12);
    expect(state.lines.at(-1)?.n).toBe(12);
  });

  it("stops at the request that would take the tab past its deposit, and says why", () => {
    const state = run([...open, { type: "work" }, request(TAB_DEPOSIT - 10_000n), request(20_000n)]);
    expect(state.owed).toBe(TAB_DEPOSIT - 10_000n);
    expect(state.count).toBe(1);
    expect(state.phase).toBe("open");
    expect(state.notice).toEqual({ tone: "info", code: "tab_full" });
  });

  it("does not start work on a tab with nothing left", () => {
    const state = run([...open, ...work(TAB_DEPOSIT), { type: "work" }]);
    expect(state.phase).toBe("open");
    expect(state.notice).toEqual({ tone: "info", code: "tab_full" });
  });

  it("ignores requests when the agent is not working", () => {
    expect(run([...open, request(50_000n)]).owed).toBe(0n);
  });
});

describe("paying the seller", () => {
  it("will not pay out less than Textile's one-dollar minimum", () => {
    const state = run([...open, ...work(420_000n), { type: "pay" }]);
    expect(state.phase).toBe("open");
    expect(state.notice).toEqual({ tone: "error", code: "below_minimum" });
  });

  it("will not pay out when nothing is owed", () => {
    expect(run([...open, { type: "pay" }]).notice).toEqual({ tone: "info", code: "nothing_owed" });
  });

  it("claims, swaps into USDT, then sells, when the agent paid in another dollar", () => {
    let state = run([
      { type: "choose_pay_in", token: "USDC" },
      ...open,
      ...work(1_100_000n),
      { type: "pay" },
    ]);
    expect(state).toMatchObject({ phase: "paying", step: "claim" });
    state = run([{ type: "step", step: "swap" }, { type: "step", step: "sell" }, paid], state);
    expect(state.phase).toBe("open");
    expect(unpaid(state)).toBe(0n);
    expect(state.lastPayout).toEqual({ usd: 1_100_000n, local: 1_595_000_000n, perDollar: NAIRA_PER_DOLLAR });
    // claim, collect, exchange, pay out
    expect(state.transactions).toEqual({ buyer: 1, seller: 4 });
  });

  it("needs one transaction fewer when the agent paid in USDT, which needs no swap", () => {
    const state = run([
      { type: "choose_pay_in", token: "USDT" },
      ...open,
      ...work(1_100_000n),
      { type: "pay" },
      paid,
    ]);
    expect(state.transactions.seller).toBe(3);
  });

  it("adds up what the seller has received over several payouts", () => {
    const state = run([
      ...open,
      ...work(1_100_000n),
      { type: "pay" },
      paid,
      ...work(1_000_000n),
      { type: "pay" },
      paid,
    ]);
    expect(state.received).toBe(3_190_000_000n);
    expect(state.collected).toBe(2_100_000n);
  });

  it("keeps the earnings on the tab when there is no live rate", () => {
    const state = run([...open, ...work(1_100_000n), { type: "pay" }, { type: "pay_failed" }]);
    expect(state.phase).toBe("open");
    expect(unpaid(state)).toBe(1_100_000n);
    expect(state.notice).toEqual({ tone: "error", code: "no_rate" });
    expect(state.received).toBe(0n);
  });
});

describe("closing the tab", () => {
  it("returns what the agent did not spend to its wallet", () => {
    const state = run([
      ...open,
      ...work(1_100_000n),
      { type: "pay" },
      paid,
      { type: "close" },
      { type: "closed" },
    ]);
    expect(state.phase).toBe("closed");
    expect(state.refunded).toBe(TAB_DEPOSIT - 1_100_000n);
    expect(state.wallet).toBe(WALLET_START - 1_100_000n);
  });

  it("asks for the seller to be paid first when earnings are still on the tab", () => {
    const state = run([...open, ...work(1_100_000n), { type: "close" }]);
    expect(state.phase).toBe("open");
    expect(state.notice).toEqual({ tone: "info", code: "pay_first" });
  });

  it("refunds the whole deposit when the agent never used the tab", () => {
    const state = run([...open, { type: "close" }, { type: "closed" }]);
    expect(state.refunded).toBe(TAB_DEPOSIT);
    expect(state.wallet).toBe(WALLET_START);
  });
});

describe("stageOf", () => {
  it("points at the next thing to do", () => {
    expect(stageOf(initialTab)).toBe("open");
    expect(stageOf(run(open))).toBe("work");
    expect(stageOf(run([...open, ...work(MINIMUM_PAYOUT - 1n)]))).toBe("work");
    expect(stageOf(run([...open, ...work(MINIMUM_PAYOUT)]))).toBe("pay");
    expect(stageOf(run([...open, ...work(MINIMUM_PAYOUT), { type: "pay" }]))).toBe("pay");
    expect(stageOf(run([...open, ...work(MINIMUM_PAYOUT), { type: "pay" }, paid]))).toBe("close");
    expect(stageOf(run([...open, { type: "close" }, { type: "closed" }]))).toBe("done");
  });

  it("goes back to work when the tab is full and the seller has been paid", () => {
    const state = run([...open, ...work(TAB_DEPOSIT), { type: "pay" }, paid]);
    expect(stageOf(state)).toBe("close");
  });
});

describe("notices", () => {
  it("clears a notice when the visitor acts on it or dismisses it", () => {
    const blocked = run([...open, { type: "pay" }]);
    expect(run([{ type: "dismiss_notice" }], blocked).notice).toBeUndefined();
    expect(run([{ type: "work" }], blocked).notice).toBeUndefined();
  });
});

describe("spotlight", () => {
  it("is on nothing while the visitor is deciding what to do", () => {
    expect(spotlight(initialTab)).toBeUndefined();
    expect(spotlight(run(open))).toBeUndefined();
  });

  it("is on the slip while the tab opens and while the agent works", () => {
    expect(spotlight(run([{ type: "open" }]))).toBe("slip");
    expect(spotlight(run([...open, { type: "work" }]))).toBe("slip");
  });

  it("is on the seller while the earnings are paid out", () => {
    expect(spotlight(run([...open, ...work(MINIMUM_PAYOUT), { type: "pay" }]))).toBe("seller");
  });

  it("is on the agent while the unspent money goes back", () => {
    const closing = run([...open, ...work(MINIMUM_PAYOUT), { type: "pay" }, paid, { type: "close" }]);
    expect(closing.phase).toBe("closing");
    expect(spotlight(closing)).toBe("agent");
  });
});

describe("a tab with real money", () => {
  const real: TabAction = { type: "mode", mode: "real", deposit: 1_200_000n };
  const funded: TabAction[] = [real, { type: "wallet", balance: 3_000_000n }];
  const hash = (digit: string) => `0x${digit.repeat(64)}`;
  const opened: TabAction[] = [...funded, { type: "open" }, { type: "opened", hash: hash("1") }];
  const spent: TabAction[] = [...opened, ...work(600_000n, 500_000n)];

  it("starts with an empty wallet until one is connected, and the deposit the seller's menu needs", () => {
    const state = run([real]);
    expect(state.mode).toBe("real");
    expect(state.wallet).toBe(0n);
    expect(state.deposit).toBe(1_200_000n);
    expect(state.receipts).toEqual([]);
  });

  it("is how the page starts: real money, an empty wallet, nothing sent", () => {
    expect(realTab.mode).toBe("real");
    expect(realTab.phase).toBe("idle");
    expect(realTab.wallet).toBe(0n);
    expect(realTab.payOut).toBe("cNGN");
    expect(realTab).toEqual(run([real]));
  });

  it("takes the deposit from the seller's menu once it has been read", () => {
    const state = tabReducer(realTab, { type: "mode", mode: "real", deposit: 1_700_000n });
    expect(state.deposit).toBe(1_700_000n);
    expect(state.mode).toBe("real");
  });

  it("keeps the deposit of an open tab whatever the menu says later", () => {
    const state = run([...opened, { type: "mode", mode: "real", deposit: 1_700_000n }]);
    expect(state.deposit).toBe(1_200_000n);
  });

  it("shows what the connected wallet really holds", () => {
    expect(run(funded).wallet).toBe(3_000_000n);
  });

  it("only changes mode while no tab is open", () => {
    const state = run([...opened, { type: "mode", mode: "practice" }]);
    expect(state.mode).toBe("real");
    expect(state.phase).toBe("open");
  });

  it("goes back to the practice wallet and deposit", () => {
    const state = run([...funded, { type: "mode", mode: "practice" }]);
    expect(state).toEqual(initialTab);
  });

  it("keeps the mode, the wallet and the deposit when a token is chosen or a tab is opened again", () => {
    const state = run([...funded, { type: "choose_pay_in", token: "USDT" }, { type: "open" }]);
    expect(state.mode).toBe("real");
    expect(state.wallet).toBe(3_000_000n);
    expect(state.deposit).toBe(1_200_000n);
  });

  it("records the deposit transaction", () => {
    const state = run(opened);
    expect(state.wallet).toBe(1_800_000n);
    expect(state.receipts).toEqual([{ step: "deposit", hash: hash("1") }]);
  });

  it("goes back to the start when the wallet refuses the deposit", () => {
    const state = run([...funded, { type: "open" }, { type: "open_failed", code: "wallet_refused" }]);
    expect(state.phase).toBe("idle");
    expect(state.wallet).toBe(3_000_000n);
    expect(state.notice).toEqual({ tone: "info", code: "wallet_refused" });
  });

  it("stops working when a request fails, keeping what was already bought", () => {
    const state = run([...opened, { type: "work" }, request(50_000n), { type: "work_failed" }]);
    expect(state.phase).toBe("open");
    expect(state.owed).toBe(50_000n);
    expect(state.notice).toEqual({ tone: "error", code: "request_failed" });
  });

  it("counts the transactions the agent really sent, and lists them", () => {
    const sent = [
      { step: "claim" as const, hash: hash("2") },
      { step: "collect" as const, hash: hash("3") },
      { step: "payout" as const, hash: hash("4") },
    ];
    const state = run([...spent, { type: "pay" }, { ...paid, sent }]);
    expect(state.transactions.seller).toBe(3);
    expect(state.receipts.map((receipt) => receipt.step)).toEqual(["deposit", "claim", "collect", "payout"]);
    expect(state.received).toBe(1_595_000_000n);
  });

  it("marks the tab claimed when the dollars are held for a later payout", () => {
    const sent = [{ step: "claim" as const, hash: hash("2") }];
    const state = run([...spent, { type: "pay" }, { type: "pay_held", sent }]);
    expect(state.phase).toBe("open");
    expect(unpaid(state)).toBe(0n);
    expect(state.received).toBe(0n);
    expect(state.notice).toEqual({ tone: "info", code: "held" });
    expect(stageOf(state)).toBe("close");
  });

  it("leaves the earnings on the tab when the settlement could not be reached", () => {
    const state = run([...spent, { type: "pay" }, { type: "pay_failed", code: "settle_failed" }]);
    expect(unpaid(state)).toBe(1_100_000n);
    expect(state.notice).toEqual({ tone: "error", code: "settle_failed" });
  });

  it("records the refund and leaves the wallet to be read from the chain", () => {
    const state = run([
      ...spent,
      { type: "pay" },
      paid,
      { type: "close" },
      { type: "closed", hash: hash("5") },
    ]);
    expect(state.phase).toBe("closed");
    expect(state.refunded).toBe(100_000n);
    expect(state.wallet).toBe(1_900_000n);
    expect(state.receipts.at(-1)).toEqual({ step: "refund", hash: hash("5") });
  });

  it("stays open when the refund could not be sent", () => {
    const state = run([...spent, { type: "pay" }, paid, { type: "close" }, { type: "close_failed" }]);
    expect(state.phase).toBe("open");
    expect(state.notice).toEqual({ tone: "error", code: "close_failed" });
  });
});
