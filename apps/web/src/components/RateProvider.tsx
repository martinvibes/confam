"use client";

import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import type { Rate } from "@/lib/rate";

interface LiveRate {
  /** cNGN base units per 1.000000 USD₮. */
  cngnPerUsdt: bigint;
  asOf: Date;
  /** True when the last attempt to reach Textile failed. */
  stale: boolean;
}

const RateContext = createContext<LiveRate | null>(null);

const POLL_MS = 20_000;

const parse = (rate: Rate): LiveRate => ({
  cngnPerUsdt: BigInt(rate.cngnPerUsdt),
  asOf: new Date(rate.asOf),
  stale: rate.stale,
});

/** Fetches the rate once, bypassing caches. Throws when it cannot be read. */
export async function fetchRate(): Promise<LiveRate> {
  const response = await fetch("/api/rate", { cache: "no-store" });
  if (!response.ok) throw new Error(`rate request failed with ${response.status}`);
  return parse((await response.json()) as Rate);
}

/** Keeps the naira rate current for everything on the page that shows money. */
export function RateProvider({ initial, children }: { initial: Rate; children: ReactNode }) {
  const [rate, setRate] = useState(() => parse(initial));

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const next = await fetchRate();
        if (!cancelled) setRate(next);
      } catch {
        // Keep showing the last figure, marked as not live.
        if (!cancelled) setRate((current) => ({ ...current, stale: true }));
      }
    };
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
