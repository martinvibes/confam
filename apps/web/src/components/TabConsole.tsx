"use client";

import { Info, LoaderCircle, Pause, Play, TriangleAlert, X } from "lucide-react";
import { useEffect, useReducer, useRef } from "react";
import { noticeText } from "@/lib/messages";
import { formatNaira, formatRate, formatUsdt, nairaFor } from "@/lib/money";
import {
  type CollectStep,
  initialTab,
  type Phase,
  remaining,
  type TabState,
  tabReducer,
  uncollected,
  usedFraction,
} from "@/lib/tab-machine";
import { signVoucher } from "@/lib/voucher";
import { fetchRate, useRate } from "./RateProvider";
import { Stamp } from "./Stamp";
import { useToast } from "./Toasts";

/** What the example seller charges, in USD₮ base units. Priced so a tab reaches a dollar in seconds. */
const MENU = [
  { path: "GET /v1/rate/ngn", price: 50_000n },
  { path: "GET /v1/rate/ngn", price: 50_000n },
  { path: "GET /v1/rate/history", price: 80_000n },
  { path: "POST /v1/quote", price: 120_000n },
] as const;

const STEPS: { step: CollectStep; label: string }[] = [
  { step: "claim", label: "Claim" },
  { step: "settle", label: "Settle" },
  { step: "quote", label: "Get rate" },
  { step: "payout", label: "Pay out" },
];

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function statusText(state: TabState): string {
  const requests = `${state.count} ${state.count === 1 ? "request" : "requests"}`;
  const text: Record<Phase, string> = {
    idle: "No tab open",
    opening: "Opening the tab",
    running: `Running, ${requests}`,
    paused: `Paused, ${requests}`,
    collecting: "Collecting",
    paid: "Paid out",
    closed: "Closed and refunded",
  };
  return text[state.phase];
}

export function TabConsole() {
  const [state, dispatch] = useReducer(tabReducer, initialTab);
  const rate = useRate();
  const notify = useToast();
  const latest = useRef(state);
  latest.current = state;

  // Opening a tab is one wallet transaction.
  useEffect(() => {
    if (state.phase !== "opening") return;
    const timer = setTimeout(() => {
      dispatch({ type: "opened" });
      notify(
        "success",
        "Tab opened.",
        `${formatUsdt(initialTab.deposit)} USDT is held on it. The agent can start paying.`,
      );
    }, 1100);
    return () => clearTimeout(timer);
  }, [state.phase, notify]);

  // While the tab runs, the agent pays for a request every few hundred milliseconds.
  // biome-ignore lint/correctness/useExhaustiveDependencies: state.count is the trigger that schedules the next request after each one lands.
  useEffect(() => {
    if (state.phase !== "running") return;
    let cancelled = false;
    const timer = setTimeout(
      async () => {
        const current = latest.current;
        const item = MENU[current.count % MENU.length] ?? MENU[0];
        const signature = await signVoucher(current.owed + item.price);
        if (!cancelled) dispatch({ type: "request", path: item.path, price: item.price, signature });
      },
      320 + Math.random() * 260,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [state.phase, state.count]);

  // A collection: claim the vouchers, settle, get a live rate, pay out.
  const collecting = state.phase === "collecting";
  useEffect(() => {
    if (!collecting) return;
    let cancelled = false;
    (async () => {
      await wait(800);
      if (cancelled) return;
      dispatch({ type: "step", step: "settle" });
      await wait(800);
      if (cancelled) return;
      dispatch({ type: "step", step: "quote" });
      try {
        const [fresh] = await Promise.all([fetchRate(), wait(700)]);
        if (cancelled) return;
        if (fresh.stale) throw new Error("no live rate");
        dispatch({ type: "step", step: "payout" });
        await wait(900);
        if (cancelled) return;
        const due = uncollected(latest.current);
        const cngn = nairaFor(due, fresh.cngnPerUsdt);
        dispatch({ type: "paid", cngn, rate: fresh.cngnPerUsdt });
        const { whole, kobo } = formatNaira(cngn);
        notify(
          "success",
          `Paid ₦${whole}.${kobo} to the seller.`,
          `${formatUsdt(due)} USDT at ₦${formatRate(fresh.cngnPerUsdt)} per dollar.`,
        );
      } catch {
        if (cancelled) return;
        dispatch({ type: "collect_failed" });
        notify(
          "error",
          "Nothing was paid out.",
          "There is no live naira rate right now. The earnings stay on the tab.",
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [collecting, notify]);

  // A notice stays long enough to read, then steps aside.
  const noticeCode = state.notice?.code;
  useEffect(() => {
    if (!noticeCode) return;
    const timer = setTimeout(() => dispatch({ type: "dismiss_notice" }), 9000);
    return () => clearTimeout(timer);
  }, [noticeCode]);

  const close = () => {
    const before = latest.current;
    dispatch({ type: "close" });
    if (uncollected(before) === 0n && before.phase !== "idle") {
      notify("success", "Tab closed.", `${formatUsdt(remaining(before))} USDT went back to the wallet.`);
    }
  };

  const due = uncollected(state);
  const settled = due === 0n && state.lastPayout !== undefined;
  const naira = formatNaira(
    settled && state.lastPayout ? state.lastPayout.cngn : nairaFor(due, rate.cngnPerUsdt),
  );
  const shownRate = settled && state.lastPayout ? state.lastPayout.rate : rate.cngnPerUsdt;
  const stepIndex = STEPS.findIndex(({ step }) => step === state.step);
  const notice = state.notice ? noticeText(state.notice.code, state) : null;
  // The stamp is drawn only once a payout has happened.
  const stamped = state.lastPayout !== undefined && (state.phase === "paid" || state.phase === "closed");

  return (
    <div className="console-wrap">
      {stamped ? <Stamp key={state.collected.toString()} className="console-stamp" /> : null}

      <div className="console panel-strong" data-stamped={stamped}>
        <div className="console-top">
          <span className="chip">Demo</span>
          <span className="host">fx-rates.example</span>
          <span className="state" aria-live="polite">
            {state.phase === "running" ? <i className="dot" data-state="live" /> : null}
            {statusText(state)}
          </span>
        </div>

        <div className="console-body">
          <div className="console-log">
            <h3>Requests, each paid with a signed IOU</h3>
            {state.requests.length === 0 ? (
              <div className="log-empty">
                <p>
                  Open a tab and the agent starts calling the API.
                  <br />
                  Each call shows up here as it is paid.
                </p>
              </div>
            ) : (
              state.requests.map((row) => (
                <div
                  className="log-row"
                  key={row.n}
                  title={`Voucher signature ${row.signature.slice(0, 18)}…`}
                >
                  <span className="n">{String(row.n).padStart(4, "0")}</span>
                  <span>{row.path}</span>
                  <span className="price">{formatUsdt(row.price)}</span>
                  <span className="signed">Signed</span>
                </div>
              ))
            )}
          </div>

          <div className="console-totals">
            <div>
              <h3>Owed on this tab</h3>
              <div className="figure">
                <span className="n">{formatUsdt(due)}</span>
                <span className="u">USDT</span>
              </div>
            </div>
            <div className="naira">
              <h3>{settled ? "Paid to the seller" : "The seller will receive"}</h3>
              <div className="figure">
                <span className="n">
                  ₦{naira.whole}.{naira.kobo}
                </span>
              </div>
              <div className="rate">
                ₦{formatRate(shownRate)} per dollar, {settled ? "at payout" : "live from Textile FX"}
              </div>
            </div>
          </div>
        </div>

        {notice && state.notice ? (
          <div
            className="console-notice"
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

        <div className="console-foot">
          {state.phase === "collecting" ? (
            <div
              className="steps-track"
              role="status"
              aria-label={`Collecting: ${STEPS[stepIndex]?.label ?? ""}`}
            >
              {STEPS.map(({ step, label }, index) => (
                <span key={step} data-done={index < stepIndex} data-now={index === stepIndex}>
                  {label}
                </span>
              ))}
            </div>
          ) : (
            <div className="usage">
              <div>
                <span>
                  {formatUsdt(state.owed)} of {formatUsdt(state.deposit)} USDT used
                </span>
                <span className="mono">{formatUsdt(remaining(state))} left</span>
              </div>
              <div className="meter">
                <i style={{ width: `${usedFraction(state) * 100}%` }} />
              </div>
            </div>
          )}

          <div className="actions">
            {state.phase === "idle" || state.phase === "closed" ? (
              <button type="button" className="btn btn-primary" onClick={() => dispatch({ type: "open" })}>
                {state.phase === "closed" ? "Open another tab" : "Open a 2 USDT tab"}
              </button>
            ) : null}
            {state.phase === "opening" ? (
              <button type="button" className="btn btn-primary" disabled>
                <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> Opening
              </button>
            ) : null}
            {state.phase === "running" ? (
              <button type="button" className="btn btn-ghost" onClick={() => dispatch({ type: "pause" })}>
                <Pause size={16} aria-hidden="true" /> Pause
              </button>
            ) : null}
            {state.phase === "paused" ? (
              <button type="button" className="btn btn-ghost" onClick={() => dispatch({ type: "resume" })}>
                <Play size={16} aria-hidden="true" /> Resume
              </button>
            ) : null}
            {state.phase === "paid" ? (
              <button type="button" className="btn btn-ghost" onClick={() => dispatch({ type: "resume" })}>
                Keep going
              </button>
            ) : null}
            {state.phase === "running" || state.phase === "paused" ? (
              <button type="button" className="btn btn-primary" onClick={() => dispatch({ type: "collect" })}>
                Collect in naira
              </button>
            ) : null}
            {state.phase === "paid" ? (
              <button type="button" className="btn btn-primary" onClick={close}>
                Close and refund
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <p className="console-note">
        The IOU signatures and the naira rate are real. The onchain steps are simulated here until the mainnet
        launch.
      </p>
    </div>
  );
}
