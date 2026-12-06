"use client";

import { type Dispatch, type RefObject, useEffect, useRef } from "react";
import { payIn, payOut } from "@/lib/currencies";
import { formatLocal, formatUsdt, localFor } from "@/lib/money";
import { livePrice } from "@/lib/rate";
import { remaining, type TabAction, type TabState, unpaid } from "@/lib/tab-machine";
import { signVoucher } from "@/lib/voucher";
import { fetchRate, type LiveRate } from "../RateProvider";
import type { useToast } from "../Toasts";

/** What the example seller charges per request, in dollar base units. */
const MENU = [
  { item: "Exchange rate, right now", price: 50_000n },
  { item: "Fuel prices, today", price: 100_000n },
  { item: "Market prices, 12 cities", price: 150_000n },
  { item: "Rate history, 30 days", price: 250_000n },
] as const;
/** How many requests the agent makes each time it is set to work. */
export const BURST = 8;
/** How long a payout waits for a fresh rate before using the live one already on the page. */
const FRESH_RATE_MS = 2_500;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs the practice tab: the same steps as a real one, in the page. The rate is live and every
 * request signs a real voucher, but no money moves.
 */
export function usePractice(
  state: TabState,
  dispatch: Dispatch<TabAction>,
  latest: RefObject<TabState>,
  rate: LiveRate,
  notify: ReturnType<typeof useToast>,
) {
  const on = state.mode === "practice";
  const held = useRef(rate);
  held.current = rate;

  // Opening a tab is one transaction from the agent's wallet.
  const opening = on && state.phase === "opening";
  useEffect(() => {
    if (!opening) return;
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
  }, [opening, dispatch, latest, notify]);

  // Working: the agent makes a handful of requests, signing a real voucher for each new total.
  const working = on && state.phase === "working";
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
  }, [working, dispatch, latest]);

  // Paying: the seller's agent claims what is owed, swaps it if it has to, and sells it on Textile.
  const paying = on && state.phase === "paying";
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
  }, [paying, dispatch, latest, notify]);

  // Closing sends back what the agent did not spend.
  const closing = on && state.phase === "closing";
  useEffect(() => {
    if (!closing) return;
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
  }, [closing, dispatch, latest, notify]);
}
