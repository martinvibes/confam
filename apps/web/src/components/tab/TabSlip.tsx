"use client";

import { Check } from "lucide-react";
import type { PayIn, PayOut } from "@/lib/currencies";
import { formatUsdt } from "@/lib/money";
import { isOpen, remaining, type TabState, unpaid } from "@/lib/tab-machine";
import { Stamp } from "../Stamp";

const STATUS: Record<TabState["phase"], string> = {
  idle: "Not open",
  opening: "Opening",
  open: "Open",
  working: "Open",
  paying: "Open",
  closing: "Closing",
  closed: "Closed",
};

/** The tab itself: a paper slip that lists what the agent bought and what is owed. */
export function TabSlip({ state, token, currency }: { state: TabState; token: PayIn; currency: PayOut }) {
  const usd = (amount: bigint) => `${formatUsdt(amount, 2)} ${token.id}`;
  const earlier = state.count - state.lines.length;
  const stamped = state.collected > 0n;
  const live = isOpen(state);
  const due = unpaid(state);
  const settled = stamped && due === 0n;
  const used = Number((state.owed * 1000n) / state.deposit) / 10;

  return (
    <div className="slip-holder" data-part="slip">
      <div className="slip-shadow">
        <div className="slip" data-phase={state.phase}>
          <div className="slip-head">
            <div>
              <div className="slip-title">
                <b>Confam tab</b>
                <span className="slip-chip" data-live={live} aria-live="polite">
                  {STATUS[state.phase]}
                </span>
              </div>
              <p>From the agent to a seller in {currency.city}</p>
            </div>
            <div className="slip-seal" data-stamped={stamped}>
              {stamped ? (
                <Stamp key={state.collected.toString()} className="slip-stamp" ink="var(--paper)" />
              ) : null}
            </div>
          </div>

          <hr />
          <div className="slip-row">
            <span>Put on the tab</span>
            <span>{state.phase === "idle" || state.phase === "opening" ? "—" : usd(state.deposit)}</span>
          </div>
          <hr />

          <div className="slip-lines">
            {state.lines.length === 0 ? (
              <p className="slip-empty">
                {live
                  ? "The tab is open. Every request the agent pays for is printed here."
                  : "Nothing on the tab yet. Open it, then let the agent work."}
              </p>
            ) : (
              <>
                {earlier > 0 ? (
                  <div className="slip-earlier">
                    and {earlier} earlier {earlier === 1 ? "request" : "requests"}
                  </div>
                ) : null}
                {state.lines.map((line) => (
                  <div
                    className="slip-line"
                    key={line.n}
                    title={line.signature ? `Signed: ${line.signature.slice(0, 20)}…` : undefined}
                  >
                    <span className="n">{String(line.n).padStart(2, "0")}</span>
                    <span>{line.item}</span>
                    <span>{formatUsdt(line.price, 2)}</span>
                    <Check size={14} strokeWidth={3} aria-label="Paid with a signature" />
                  </div>
                ))}
              </>
            )}
          </div>

          <hr />
          <div className="slip-row slip-total">
            <span>{settled ? "Paid to the seller" : "Owed to the seller"}</span>
            <span>{usd(settled ? state.collected : due)}</span>
          </div>
          {stamped && !settled ? (
            <div className="slip-row">
              <span>Already paid to the seller</span>
              <span>{usd(state.collected)}</span>
            </div>
          ) : null}
          <div className="slip-row">
            <span>{state.phase === "closed" ? "Returned to the agent" : "Left for the agent"}</span>
            <span>{state.phase === "idle" || state.phase === "opening" ? "—" : usd(remaining(state))}</span>
          </div>
          <div className="slip-meter" aria-hidden="true">
            <i style={{ width: `${used}%` }} />
          </div>
          <p className="slip-foot">
            {state.count === 0
              ? "Requests are paid by signature. They cost no gas."
              : `${state.count} ${state.count === 1 ? "request" : "requests"} paid by signature. No gas, no transactions.`}
          </p>
        </div>
      </div>
    </div>
  );
}
