"use client";

import { LoaderCircle, TriangleAlert, Wallet } from "lucide-react";
import { explorerAddress } from "@/lib/config";
import { formatUsdt } from "@/lib/money";
import type { TabState } from "@/lib/tab-machine";
import type { Real } from "./useReal";

const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

/**
 * Says, before any wallet prompt, exactly what real money will do, and why the tab cannot open when
 * it cannot.
 */
export function RealBar({ state, real, spend }: { state: TabState; real: Real; spend: bigint }) {
  const deposit = `${formatUsdt(state.deposit, 2)} ${state.payIn}`;
  const back = `${formatUsdt(state.deposit - spend, 2)} ${state.payIn}`;
  const problem = problemOf(state, real, deposit);

  return (
    <div className="real-bar" data-problem={problem ? "true" : undefined}>
      <div className="real-terms">
        <p>
          <b>This tab is real.</b> Your wallet puts {deposit} on a tab with Confam's demo seller on Celo. The
          agent spends {formatUsdt(spend, 2)} of it on eight live exchange rates, the seller is paid in naira,
          and {back} comes back when you close the tab.
        </p>
        {real.account ? (
          <div className="real-account">
            <span className="chip chip-ok">
              <span className="dot" aria-hidden="true" /> Connected
            </span>
            <a className="link mono" href={explorerAddress(real.account)} target="_blank" rel="noreferrer">
              {short(real.account)}
            </a>
            <button type="button" className="text-btn" onClick={real.disconnect}>
              Disconnect
            </button>
          </div>
        ) : null}
      </div>

      {problem ? (
        <div className="real-problem" role="status">
          {problem.busy ? (
            <LoaderCircle size={18} className="animate-spin" aria-hidden="true" />
          ) : (
            <TriangleAlert size={18} aria-hidden="true" />
          )}
          <p>
            <b>{problem.title}</b> {problem.body}
          </p>
          {problem.action ? (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={problem.action.busy}
              onClick={problem.action.run}
            >
              {problem.action.busy ? (
                <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
              ) : null}
              {problem.action.label}
            </button>
          ) : null}
        </div>
      ) : null}

      {!real.account && !problem ? (
        <p className="real-hint">
          <Wallet size={16} aria-hidden="true" /> Works with MetaMask or any other wallet in this browser. You
          need {deposit} and a little CELO for gas.
        </p>
      ) : null}
    </div>
  );
}

interface Problem {
  title: string;
  body: string;
  busy?: boolean;
  action?: { label: string; run: () => void; busy?: boolean };
}

/** The one thing standing between the visitor and a real tab, if anything is. */
function problemOf(state: TabState, real: Real, deposit: string): Problem | undefined {
  if (real.seller.status === "loading" || real.seller.status === "unknown") {
    return { title: "Reaching the seller.", body: "Reading its menu and prices.", busy: true };
  }
  if (real.seller.status === "unreachable") {
    return {
      title: "The demo seller cannot be reached right now.",
      body: "No tab can open until it answers. Practice mode works without it.",
      action: { label: "Try again", run: real.enter },
    };
  }
  if (real.seller.status === "resting") {
    return {
      title: "The seller's agent is out of gas money.",
      body: "It cannot settle a new tab until it is topped up, so none can open. Practice mode still works.",
    };
  }
  if (real.walletProblem === "none") {
    return {
      title: "No wallet found in this browser.",
      body: "Open this page in the browser of a wallet app such as MetaMask, or install a wallet extension. Practice mode needs none.",
    };
  }
  if (real.walletProblem === "refused") {
    return {
      title: "The wallet was not connected.",
      body: "You declined in your wallet. Nothing was shared.",
    };
  }
  if (real.walletProblem === "failed") {
    return {
      title: "The wallet did not connect.",
      body: "It may be busy with another request, or it could not switch to Celo. Open it and try again.",
    };
  }
  if (real.leftover > 0n) {
    return {
      title: `A tab from an earlier visit still has ${formatUsdt(real.leftover, 2)} ${state.payIn} on it.`,
      body: "Close it first. What was not spent comes back to your wallet.",
      action: { label: "Close it", run: real.closeLeftover, busy: real.closingLeftover },
    };
  }
  if (state.phase !== "idle" && state.phase !== "closed") return undefined;
  if (real.blocker === "no_dollars") {
    return {
      title: `This wallet holds ${formatUsdt(state.wallet, 2)} ${state.payIn} on Celo.`,
      body: `The tab needs ${deposit}. Add some, or choose the other dollar above.`,
    };
  }
  if (real.blocker === "no_gas") {
    return {
      title: "This wallet has almost no CELO.",
      body: "The deposit is a transaction and needs a few cents of CELO for gas.",
    };
  }
  return undefined;
}
