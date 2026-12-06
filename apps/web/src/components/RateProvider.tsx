"use client";

import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import type { PayOutId } from "@/lib/currencies";
import type { Rate } from "@/lib/rate";

export interface LiveRate {
  /** cNGN base units per 1.000000 USD₮. */
  cngnPerUsdt: bigint;
  /** Base units of each payout token per 1.000000 USD₮. Missing when Textile has no price for it. */
  perDollar: Partial<Record<PayOutId, bigint>>;
  asOf: Date;
  /** True until this browser has read the figures from Textile, and again whenever that fails. */
  stale: boolean;
  /** True when the last attempt to reach Textile failed. */
  unreachable: boolean;
}

const RateContext = createContext<LiveRate | null>(null);

const POLL_MS = 20_000;

const parse = (rate: Rate): LiveRate => ({
  cngnPerUsdt: BigInt(rate.cngnPerUsdt),
  perDollar: Object.fromEntries(
    Object.entries(rate.perDollar ?? {}).map(([currency, amount]) => [currency, BigInt(amount)]),
  ),
  asOf: new Date(rate.asOf),
  stale: rate.stale,
  unreachable: rate.stale,
});

/** Fetches the rate once, bypassing caches. Throws when it cannot be read within `timeoutMs`. */
export async function fetchRate(timeoutMs = 10_000): Promise<LiveRate> {
  const response = await fetch("/api/rate", { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`rate request failed with ${response.status}`);
  return parse((await response.json()) as Rate);
}

/**
 * Keeps the rates current for everything on the page that shows money.
 *
 * `initial` was read when the page was built, so it is shown but not trusted: it counts as stale
 * until the first reading from this browser arrives, which is asked for as soon as the page loads.
 */
export function RateProvider({ initial, children }: { initial: Rate; children: ReactNode }) {
  const [rate, setRate] = useState<LiveRate>(() => ({ ...parse(initial), stale: true, unreachable: false }));

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const next = await fetchRate();
        if (!cancelled) setRate(next);
      } catch {
        // Keep showing the last figure, marked as not live.
        if (!cancelled) setRate((current) => ({ ...current, stale: true, unreachable: true }));
      }
    };
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  return <RateContext.Provider value={rate}>{children}</RateContext.Provider>;
}

export function useRate(): LiveRate {
  const rate = useContext(RateContext);
  if (!rate) throw new Error("useRate must be used inside RateProvider");
  return rate;
}
