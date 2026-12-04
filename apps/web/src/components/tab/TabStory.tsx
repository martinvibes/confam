"use client";

import { Info, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { useEffect, useReducer, useRef } from "react";
import { PAY_IN, PAY_OUT, type PayInId, type PayOutId, payIn, payOut } from "@/lib/currencies";
import { noticeText } from "@/lib/messages";
import { formatLocal, formatUsdt, localFor } from "@/lib/money";
import { livePrice } from "@/lib/rate";
import {
  initialTab,
  MINIMUM_PAYOUT,
  remaining,
  spotlight,
  stageOf,
  type TabState,
  tabReducer,
  unpaid,
} from "@/lib/tab-machine";
import { signVoucher } from "@/lib/voucher";
import { fetchRate, useRate } from "../RateProvider";
import { useToast } from "../Toasts";
import { bringIntoView } from "./bring-into-view";
import { Picker } from "./Picker";
import { Route } from "./Route";
import { Steps } from "./Steps";
import { TabSlip } from "./TabSlip";
import { AgentWallet, SellerWallet } from "./Wallets";

/** What the example seller charges per request, in dollar base units. */
const MENU = [
  { item: "Exchange rate, right now", price: 50_000n },
  { item: "Fuel prices, today", price: 100_000n },
  { item: "Market prices, 12 cities", price: 150_000n },
  { item: "Rate history, 30 days", price: 250_000n },
] as const;
/** How many requests the agent makes each time it is set to work. */
const BURST = 8;
/** How long a payout waits for a fresh rate before using the live one already on the page. */
const FRESH_RATE_MS = 2_500;

const PAY_IN_OPTIONS = PAY_IN.map((token) => ({ id: token.id, mark: "$", label: token.id }));
const PAY_OUT_OPTIONS = PAY_OUT.map((currency) => ({
  id: currency.id,
  mark: currency.sign,
  label: currency.name,
  detail: currency.id,
}));

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function TabStory() {
  const [state, dispatch] = useReducer(tabReducer, initialTab);
  const rate = useRate();
  const notify = useToast();
  const latest = useRef(state);
  latest.current = state;
  const held = useRef(rate);
  held.current = rate;
  const stageRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);

  const token = payIn(state.payIn);
  const currency = payOut(state.payOut);
  const perDollar = rate.perDollar[currency.id];
  const usd = (amount: bigint) => `${formatUsdt(amount, 2)} ${token.id}`;
  const local = (amount: bigint) => {
    const { whole, cents } = formatLocal(amount, currency.decimals);
    return `${currency.sign}${whole}.${cents}`;
  };

  // Opening a tab is one transaction from the agent's wallet.
  useEffect(() => {
    if (state.phase !== "opening") return;
    const timer = setTimeout(() => {
      dispatch({ type: "opened" });
      const now = latest.current;
      notify(
        "success",
        "Tab opened.",
        `${formatUsdt(now.deposit, 2)} ${now.payIn} is on it. The agent can start buying.`,
      );
    }, 1200);
    return () => clearTimeout(timer);
  }, [state.phase, notify]);

  // Working: the agent makes a handful of requests, signing a real voucher for each new total.
  const working = state.phase === "working";
  useEffect(() => {
    if (!working) return;
    let cancelled = false;
    (async () => {
      for (let made = 0; made < BURST && !cancelled; made++) {
        await wait(150 + Math.random() * 90);
        const current = latest.current;
        if (cancelled || current.phase !== "working") return;
        const { item, price } = MENU[current.count % MENU.length] ?? MENU[0];
        const signature = await signVoucher(current.owed + price);
        if (cancelled) return;
        dispatch({ type: "request", item, price, signature });
      }
      if (!cancelled) dispatch({ type: "rest" });
    })();
    return () => {
      cancelled = true;
    };
  }, [working]);

  // Paying: the seller's agent claims what is owed, swaps it if it has to, and sells it on Textile.
  const paying = state.phase === "paying";
  useEffect(() => {
    if (!paying) return;
    let cancelled = false;
    (async () => {
      const tab = latest.current;
      const target = payOut(tab.payOut);
      await wait(950);
      if (cancelled) return;
      if (!payIn(tab.payIn).bridge) {
        dispatch({ type: "step", step: "swap" });
        await wait(950);
        if (cancelled) return;
      }
      dispatch({ type: "step", step: "sell" });
      try {
        const [fresh] = await Promise.all([fetchRate(FRESH_RATE_MS).catch(() => undefined), wait(1100)]);
        if (cancelled) return;
        const price = livePrice(target.id, fresh, held.current);
        if (!price) throw new Error("no live rate");
        const due = unpaid(latest.current);
        const received = localFor(due, price);
        dispatch({ type: "paid", local: received, perDollar: price });
        const { whole, cents } = formatLocal(received, target.decimals);
        const each = formatLocal(price, target.decimals);
        notify(
          "success",
          `Paid ${target.sign}${whole}.${cents} to the seller.`,
          `${formatUsdt(due, 2)} ${tab.payIn} at ${target.sign}${each.whole}.${each.cents} per dollar.`,
        );
      } catch {
        if (cancelled) return;
        dispatch({ type: "pay_failed" });
        notify(
          "error",
          "Nothing was paid out.",
          `There is no live ${target.word} rate right now. The earnings stay on the tab.`,
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [paying, notify]);

  // Closing sends back what the agent did not spend.
  useEffect(() => {
    if (state.phase !== "closing") return;
    const timer = setTimeout(() => {
      const before = latest.current;
      dispatch({ type: "closed" });
      notify(
        "success",
        "Tab closed.",
        `${formatUsdt(remaining(before), 2)} ${before.payIn} went back to the agent's wallet.`,
      );
    }, 1100);
    return () => clearTimeout(timer);
  }, [state.phase, notify]);

  // On a phone the three parts stack, so the one that is changing is brought into view.
  const part = spotlight(state);
  useEffect(() => {
    if (!part) return;
    bringIntoView(stageRef.current?.querySelector(`[data-part="${part}"]`), controlsRef.current);
  }, [part]);

  // A notice stays long enough to read, then steps aside.
  const noticeCode = state.notice?.code;
  useEffect(() => {
    if (!noticeCode) return;
    const timer = setTimeout(() => dispatch({ type: "dismiss_notice" }), 9000);
    return () => clearTimeout(timer);
  }, [noticeCode]);

  const stage = stageOf(state);
  const notice = state.notice ? noticeText(state.notice.code, state) : null;
  const canWork = state.phase === "open" && remaining(state) > 0n;
  const locked = state.phase !== "idle" && state.phase !== "closed";

  // Money moving between the three: the deposit, each signature, the payout, the refund.
  const leftFlow =
    state.phase === "opening" ? "forward" : state.phase === "closing" ? "back" : working ? "sign" : undefined;
  const rightFlow = paying && state.step === "sell" ? "forward" : undefined;

  return (
    <div className="tab-story">
      <div className="sides">
        <Picker<PayInId>
          label="The agent pays in"
          options={PAY_IN_OPTIONS}
          value={state.payIn}
          locked={locked}
          onChange={(id) => dispatch({ type: "choose_pay_in", token: id })}
        />
        <Picker<PayOutId>
          label="The seller is paid in"
          options={PAY_OUT_OPTIONS}
          value={state.payOut}
          locked={locked}
          align="end"
          onChange={(id) => dispatch({ type: "choose_pay_out", currency: id })}
        />
      </div>

      <div className="stage" ref={stageRef}>
        <AgentWallet state={state} token={token} />
        <div className="wire" data-flow={leftFlow} aria-hidden="true">
          <i key={leftFlow === "sign" ? state.count : leftFlow} />
        </div>
        <TabSlip state={state} token={token} currency={currency} />
        <div className="wire" data-flow={rightFlow} aria-hidden="true">
          <i />
        </div>
        <SellerWallet state={state} currency={currency} perDollar={perDollar} stale={rate.stale} />
      </div>

      <Route state={state} token={token} currency={currency} />

      <div className="tab-controls" ref={controlsRef}>
        <Steps stage={stage} />

        {notice && state.notice ? (
          <div
            className="tab-notice"
            data-tone={state.notice.tone}
            role={state.notice.tone === "error" ? "alert" : "status"}
          >
            {state.notice.tone === "error" ? (
              <TriangleAlert size={18} aria-hidden="true" />
            ) : (
              <Info size={18} aria-hidden="true" />
            )}
            <p>
              <b>{notice.title}</b> {notice.body}
            </p>
            <button
              type="button"
              className="icon-btn"
              onClick={() => dispatch({ type: "dismiss_notice" })}
              aria-label="Dismiss"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        ) : null}

        <div className="tab-action">
          <p className="tab-hint" aria-live="polite">
            {hint(state, { usd, local, word: currency.word, swapped: !token.bridge, token: token.id })}
          </p>
          <div className="actions">
            {canWork && (stage === "pay" || stage === "close") ? (
              <button type="button" className="btn btn-ghost" onClick={() => dispatch({ type: "work" })}>
                <span className="wide">Let the agent work</span>
                <span className="narrow">Work more</span>
              </button>
            ) : null}

            {stage === "open" || stage === "done" ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={state.phase === "opening"}
                onClick={() => dispatch({ type: "open" })}
              >
                {state.phase === "opening" ? (
                  <>
                    <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> Opening
                  </>
                ) : stage === "done" ? (
                  "Open another tab"
                ) : (
                  `Open a ${usd(state.deposit)} tab`
                )}
              </button>
            ) : null}

            {stage === "work" ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={working}
                onClick={() => dispatch({ type: "work" })}
              >
                {working ? (
                  <>
                    <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> Working
                  </>
                ) : (
                  "Let the agent work"
                )}
              </button>
            ) : null}

            {stage === "pay" ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={paying || working}
                onClick={() => dispatch({ type: "pay" })}
              >
                {paying ? (
                  <>
                    <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> Paying
                  </>
                ) : (
                  `Pay the seller in ${currency.word}`
                )}
              </button>
            ) : null}

            {stage === "close" ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={state.phase === "closing" || working}
                onClick={() => dispatch({ type: "close" })}
              >
                {state.phase === "closing" ? (
                  <>
                    <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> Closing
                  </>
                ) : (
                  "Close the tab"
                )}
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <p className="tab-note">
        This tab runs in your browser. The rate is live from Textile FX and each request signs a real voucher,
        but no money moves here. The one below moved real money.
      </p>
    </div>
  );
}

interface HintWords {
  usd: (amount: bigint) => string;
  local: (amount: bigint) => string;
  word: string;
  token: string;
  swapped: boolean;
}

/** One or two plain sentences about what the next press does, or what is happening now. */
function hint(state: TabState, { usd, local, word, token, swapped }: HintWords): string {
  const due = unpaid(state);
  const requests = plural(state.count, "request", "requests");
  switch (state.phase) {
    case "idle":
      return `The agent's wallet puts ${usd(state.deposit)} on a tab with the seller. It is the only transaction the agent ever sends.`;
    case "opening":
      return `The agent's wallet is sending ${usd(state.deposit)} to the tab.`;
    case "working":
      return `The agent is buying. ${requests} paid so far, each with a signature and none with a transaction.`;
    case "paying":
      if (state.step === "claim") return `The seller's agent is claiming ${usd(due)} from the tab.`;
      if (state.step === "swap")
        return `Swapping ${token} to USDT in a Uniswap pool, inside the seller's account.`;
      return `Selling the USDT for ${word} on Textile FX and sending it to the seller.`;
    case "closing":
      return `Sending the ${usd(remaining(state))} the agent did not spend back to its wallet.`;
    case "closed":
      return `Done. The agent sent 1 transaction and paid for ${requests}. The seller received ${local(state.received)} without holding a dollar${swapped ? " or touching a swap" : ""}.`;
    case "open":
      break;
  }
  if (state.count === 0) {
    return "Each request the agent makes is paid with a signature that raises the running total. Nothing goes to the chain, so it costs no gas.";
  }
  if (due >= MINIMUM_PAYOUT) {
    return `The seller is owed ${usd(due)}. One press and the seller's agent claims it${swapped ? ", swaps it to USDT," : ""} and sells it for ${word} on Textile FX.`;
  }
  if (due > 0n) {
    return `The seller is owed ${usd(due)}. Textile converts from ${usd(MINIMUM_PAYOUT)} up, so let the agent work a little more.`;
  }
  return `The seller has been paid ${local(state.received)}. Close the tab and the ${usd(remaining(state))} the agent did not spend goes back to its wallet.`;
}
