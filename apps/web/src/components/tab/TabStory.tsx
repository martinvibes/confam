"use client";

import { Info, LoaderCircle, TriangleAlert, Wallet, X } from "lucide-react";
import { useEffect, useReducer, useRef } from "react";
import { PAY_IN, PAY_OUT, type PayInId, type PayOutId, payIn, payOut } from "@/lib/currencies";
import { noticeText } from "@/lib/messages";
import { formatLocal, formatUsdt } from "@/lib/money";
import { costOf, ordersFrom } from "@/lib/real/plan";
import {
  initialTab,
  MINIMUM_PAYOUT,
  type Mode,
  remaining,
  spotlight,
  stageOf,
  type TabState,
  tabReducer,
  unpaid,
} from "@/lib/tab-machine";
import { useRate } from "../RateProvider";
import { useToast } from "../Toasts";
import { bringIntoView } from "./bring-into-view";
import { ModeSwitch } from "./ModeSwitch";
import { Picker } from "./Picker";
import { RealBar } from "./RealBar";
import { Receipts } from "./Receipts";
import { Route } from "./Route";
import { Steps } from "./Steps";
import { TabSlip } from "./TabSlip";
import { BURST, usePractice } from "./usePractice";
import { useReal } from "./useReal";
import { AgentWallet, SellerWallet } from "./Wallets";

const PAY_IN_OPTIONS = PAY_IN.map((token) => ({ id: token.id, mark: "$", label: token.id }));
const PAY_OUT_OPTIONS = PAY_OUT.map((currency) => ({
  id: currency.id,
  mark: currency.sign,
  label: currency.name,
  detail: currency.id,
}));

/** The hosted demo seller takes the two dollars it has a route for, and is paid in naira. */
const REAL_PAY_IN = PAY_IN_OPTIONS.filter((option) => option.id !== "USAT");
const REAL_PAY_OUT = PAY_OUT_OPTIONS.filter((option) => option.id === "cNGN");

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function TabStory() {
  const [state, dispatch] = useReducer(tabReducer, initialTab);
  const rate = useRate();
  const notify = useToast();
  const latest = useRef(state);
  latest.current = state;
  const stageRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);

  // The same tab, run two ways: in the page, or with the visitor's own dollars on mainnet.
  usePractice(state, dispatch, latest, rate, notify);
  const real = useReal(state, dispatch, latest, notify);
  const isReal = state.mode === "real";
  const working = state.phase === "working";
  const paying = state.phase === "paying";

  const token = payIn(state.payIn);
  const currency = payOut(state.payOut);
  const perDollar = rate.perDollar[currency.id];
  const usd = (amount: bigint) => `${formatUsdt(amount, 2)} ${token.id}`;
  const local = (amount: bigint) => {
    const { whole, cents } = formatLocal(amount, currency.decimals);
    return `${currency.sign}${whole}.${cents}`;
  };
  const menu =
    real.seller.status === "ready" || real.seller.status === "resting" ? real.seller.info.menu : [];
  /** What the first burst of a real tab costs. Until the menu is read, all of the deposit but the spare. */
  const spend = menu.length > 0 ? costOf(ordersFrom(menu, 0, BURST)) : state.deposit - 100_000n;
  const setMode = (mode: Mode) => (mode === "real" ? real.enter() : dispatch({ type: "mode", mode }));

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
    <div className="tab-story" data-mode={state.mode}>
      <ModeSwitch mode={state.mode} locked={locked} onChange={setMode} />

      <div className="sides">
        <Picker<PayInId>
          label={isReal ? "You pay in" : "The agent pays in"}
          options={isReal ? REAL_PAY_IN : PAY_IN_OPTIONS}
          value={state.payIn}
          locked={locked}
          onChange={(id) => dispatch({ type: "choose_pay_in", token: id })}
        />
        <Picker<PayOutId>
          label="The seller is paid in"
          options={isReal ? REAL_PAY_OUT : PAY_OUT_OPTIONS}
          value={state.payOut}
          locked={locked}
          align="end"
          onChange={(id) => dispatch({ type: "choose_pay_out", currency: id })}
        />
      </div>

      {isReal ? <RealBar state={state} real={real} spend={spend} /> : null}

      <div className="stage" ref={stageRef}>
        <AgentWallet state={state} token={token} owner={isReal ? (real.account ?? "nobody") : undefined} />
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
            {hint(state, {
              usd,
              local,
              word: currency.word,
              swapped: !token.bridge,
              token: token.id,
              connected: Boolean(real.account),
            })}
          </p>
          <div className="actions">
            {canWork && (stage === "pay" || stage === "close") ? (
              <button type="button" className="btn btn-ghost" onClick={() => dispatch({ type: "work" })}>
                <span className="wide">Let the agent work</span>
                <span className="narrow">Work more</span>
              </button>
            ) : null}

            {(stage === "open" || stage === "done") && isReal && !real.account ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={real.connecting}
                onClick={real.connect}
              >
                {real.connecting ? (
                  <>
                    <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> Connecting
                  </>
                ) : (
                  <>
                    <Wallet size={17} aria-hidden="true" /> Connect a wallet
                  </>
                )}
              </button>
            ) : null}

            {(stage === "open" || stage === "done") && !(isReal && !real.account) ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={state.phase === "opening" || (isReal && !real.canOpen)}
                onClick={() => dispatch({ type: "open" })}
              >
                {state.phase === "opening" ? (
                  <>
                    <LoaderCircle size={17} className="animate-spin" aria-hidden="true" />
                    {isReal ? "Confirm in your wallet" : "Opening"}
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

      {isReal ? <Receipts receipts={state.receipts} /> : null}

      <p className="tab-note">
        {isReal
          ? "The seller here is Confam's own demo seller, so what the agent spends is paid to us, as naira. Your deposit sits in x402's settlement contract, never with us, and only what you sign for can be claimed."
          : "This tab runs in your browser. The rate is live from Textile FX and each request signs a real voucher, but no money moves here. Switch to real money to run it on Celo with your own wallet."}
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
  /** With real money: whether a wallet is connected. */
  connected: boolean;
}

/** What is different to say when the money is real: a wallet asks, a chain takes time. */
function realHint(state: TabState, { usd, token, swapped, connected }: HintWords): string | undefined {
  const due = unpaid(state);
  switch (state.phase) {
    case "idle":
      return connected
        ? `Your wallet puts ${usd(state.deposit)} on a tab with the seller. It asks twice: to allow the amount, then to send it. After that you send nothing else.`
        : "Connect a wallet to open a tab with your own dollars. Nothing is asked of it until you press open.";
    case "opening":
      return `Confirm the two requests in your wallet. After that the deposit takes a few seconds to settle on Celo.`;
    case "working":
      return `The agent is buying live exchange rates from the seller. ${plural(state.count, "request", "requests")} paid so far, each with a signature made in this browser and none with a transaction.`;
    case "paying":
      if (state.step === "claim")
        return `The seller's agent is claiming ${usd(due)} from the tab on Celo. A full payout takes a few transactions and about a quarter of a minute.`;
      if (state.step === "swap")
        return `Swapping ${token} to USDT in a Uniswap pool, inside the seller's account.`;
      return "Selling the USDT for naira on Textile FX and sending it to the seller. Almost there.";
    case "closing":
      return `The seller's agent is sending the ${usd(remaining(state))} you did not spend back to your wallet.`;
    case "closed":
      return `Done, on mainnet. Your wallet made one deposit and paid for ${plural(state.count, "request", "requests")} with signatures. The links below show every transaction${swapped ? ", the swap included" : ""}.`;
    case "open":
      return undefined;
  }
}

/** One or two plain sentences about what the next press does, or what is happening now. */
function hint(state: TabState, words: HintWords): string {
  const { usd, local, word, token, swapped } = words;
  const said = state.mode === "real" ? realHint(state, words) : undefined;
  if (said) return said;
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
  const wallet = state.mode === "real" ? "your wallet" : "its wallet";
  return `The seller has been paid ${local(state.received)}. Close the tab and the ${usd(remaining(state))} the agent did not spend goes back to ${wallet}.`;
}
