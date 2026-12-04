"use client";

import type { ReactNode } from "react";
import { formatNaira, formatRate, nairaFor } from "@/lib/money";
import { useRate } from "./RateProvider";
import { useAnimatedNumber } from "./useAnimatedNumber";

/** The amount of proven work the hero prices: 1.5 USD₮, the size of the tab in our end-to-end test. */
const PROVEN_WORK = 1_500_000n;

const clock = new Intl.DateTimeFormat("en-NG", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZone: "Africa/Lagos",
});

export function Hero({ backdrop }: { backdrop?: ReactNode }) {
  const rate = useRate();
  const target = Number(nairaFor(PROVEN_WORK, rate.cngnPerUsdt));
  const shown = useAnimatedNumber(target);
  const { whole, kobo } = formatNaira(BigInt(Math.round(shown)));

  return (
    <section className="hero" id="top">
      {backdrop}
      <div className="wrap">
        <div className="hero-lead">
          <h1>
            Proof first.
            <br />
            Money after.
          </h1>
          <p>
            Confam holds payment in dollars, releases it when the work is proven onchain, and pays the person
            who did it in naira.
          </p>
        </div>

        <div className="hero-figure" role="img" aria-label={`${whole} naira ${kobo} kobo`}>
          ₦{whole}
          <span className="kobo">.{kobo}</span>
        </div>

        <div className="hero-caption">
          <p>What 1.5 USDT of proven work pays a seller right now, in one transaction.</p>
          <div className="actions">
            <a className="btn btn-primary" href="#tabs">
              Run a tab
            </a>
            <a className="btn btn-ghost" href="#jobs">
              See how a job works
            </a>
          </div>
        </div>

        <div className="hero-meta">
          <i className="dot" data-state={rate.unreachable ? "stale" : "live"} />
          <span suppressHydrationWarning>
            {rate.unreachable
              ? `Textile can't be reached. Showing ₦${formatRate(rate.cngnPerUsdt)} per dollar, last read ${clock.format(rate.asOf)} WAT.`
              : `₦${formatRate(rate.cngnPerUsdt)} per dollar, from Textile FX at ${clock.format(rate.asOf)} WAT`}
          </span>
        </div>
      </div>
    </section>
  );
}
