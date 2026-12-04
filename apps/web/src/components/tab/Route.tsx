"use client";

import { type PayIn, type PayOut, payIn, routeFor } from "@/lib/currencies";
import type { PayStep, TabState } from "@/lib/tab-machine";

type LegState = "idle" | "now" | "done";

function Token({ mark, label, state }: { mark: string; label: string; state: LegState }) {
  return (
    <span className="tok" data-state={state}>
      <i className="coin" aria-hidden="true">
        {mark}
      </i>
      {label}
    </span>
  );
}

const ORDER: PayStep[] = ["claim", "swap", "sell"];
const stateOf = (step: PayStep, now: PayStep | undefined, done: boolean): LegState => {
  if (done) return "done";
  if (!now) return "idle";
  if (step === now) return "now";
  return ORDER.indexOf(step) < ORDER.indexOf(now) ? "done" : "idle";
};

/**
 * Where the money goes, as one sentence. The agent's dollars reach the seller in the seller's own
 * currency, and the swaps in between belong to neither of them.
 */
export function Route({ state, token, currency }: { state: TabState; token: PayIn; currency: PayOut }) {
  const legs = routeFor(token.id, currency.id);
  const swapped = legs.length > 1;
  const settled = state.phase !== "paying" && state.collected > 0n && state.owed === state.collected;
  const at = (step: PayStep) => stateOf(step, state.step, settled);

  return (
    <p className="route">
      The agent pays in{" "}
      <span className="keep">
        <Token mark="$" label={token.id} state={at("claim")} />.
      </span>{" "}
      {swapped ? (
        <>
          The seller's account swaps it to <Token mark="$" label={payIn("USDT").id} state={at("swap")} /> in a
          Uniswap pool, then sells that for{" "}
        </>
      ) : (
        <>The seller's account sells it for </>
      )}
      <Token mark={currency.sign} label={currency.word} state={at("sell")} /> on Textile FX.
    </p>
  );
}
