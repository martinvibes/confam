"use client";

import { Bot, Store } from "lucide-react";
import type { PayIn, PayOut } from "@/lib/currencies";
import { formatLocal, formatUsdt } from "@/lib/money";
import type { TabState } from "@/lib/tab-machine";
import { isOpen, unpaid } from "@/lib/tab-machine";
import { TokenIcon } from "../TokenIcon";
import { Amount, hundredths } from "./Amount";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

interface AgentWalletProps {
  state: TabState;
  token: PayIn;
  /** With real money: the connected wallet's address, or "nobody" until one is connected. */
  owner?: string;
}

/** The buyer: an agent with dollars. It sends one transaction, to open the tab. */
export function AgentWallet({ state, token, owner }: AgentWalletProps) {
  const sent = state.transactions.buyer;
  const mine = owner !== undefined;
  const connected = mine && owner !== "nobody";
  let line = mine
    ? connected
      ? "Read from Celo just now. The agent spends from it only through the tab."
      : "Connect a wallet to see what it holds on Celo."
    : "Ready to open a tab with a seller it has never met.";
  if (isOpen(state))
    line = `${formatUsdt(state.deposit - state.owed, 2)} ${token.id} of ${mine ? "your" : "its"} money is still on the tab.`;
  if (state.phase === "closed") {
    line = `${formatUsdt(state.refunded ?? 0n, 2)} ${token.id} came back when the tab closed.`;
  }

  return (
    <div className="wallet" data-part="agent">
      <div className="wallet-head">
        <span className="avatar">
          <Bot size={20} aria-hidden="true" />
        </span>
        <div>
          <b>{mine ? "Your wallet" : "The agent's wallet"}</b>
          <small>{connected ? `${owner.slice(0, 6)}…${owner.slice(-4)}` : "Buys by the request"}</small>
        </div>
      </div>
      <div className="wallet-amount">
        <Amount value={hundredths(state.wallet, 6)} />
        <span className="unit">
          <TokenIcon src={token.icon} size={20} />
          {token.id}
        </span>
      </div>
      <p>{line}</p>
      <span className="wallet-foot">
        {sent === 0
          ? "No transactions sent"
          : `${mine ? count(sent, "deposit", "deposits") : count(sent, "transaction", "transactions")} sent`}
      </span>
    </div>
  );
}

interface SellerWalletProps {
  state: TabState;
  currency: PayOut;
  /** Base units of the payout token one dollar buys right now. Undefined when Textile has no price. */
  perDollar: bigint | undefined;
  stale: boolean;
}

/** The seller: paid in their own currency, by a settlement agent that does the converting. */
export function SellerWallet({ state, currency, perDollar, stale }: SellerWalletProps) {
  const due = unpaid(state);
  const onTheWay = perDollar ? formatLocal((due * perDollar) / 1_000_000n, currency.decimals) : undefined;
  const rate = perDollar ? formatLocal(perDollar, currency.decimals) : undefined;
  const paid = state.received > 0n;

  let line = `Sells by the request, priced in dollars. Wants ${currency.word}.`;
  if (due > 0n && onTheWay)
    line = `About ${currency.sign}${onTheWay.whole}.${onTheWay.cents} is owed and waiting on the tab.`;
  if (due > 0n && !onTheWay) line = `${formatUsdt(due, 2)} dollars are owed and waiting on the tab.`;
  if (paid && due === 0n) line = `Paid in ${currency.word}. It never held a dollar or touched a swap.`;

  return (
    <div className="wallet" data-part="seller" data-paid={paid}>
      <div className="wallet-head">
        <span className="avatar">
          <Store size={20} aria-hidden="true" />
        </span>
        <div>
          <b>The seller's wallet</b>
          <small>{currency.city}</small>
        </div>
      </div>
      <div className="wallet-amount">
        <Amount value={hundredths(state.received, currency.decimals)} sign={currency.sign} />
        <span className="unit">
          <TokenIcon src={currency.icon} size={20} />
          {currency.id}
        </span>
      </div>
      <p>{line}</p>
      <span className="wallet-foot" suppressHydrationWarning>
        {rate
          ? `${currency.sign}${rate.whole}.${rate.cents} per dollar, ${stale ? "last read from" : "live from"} Textile FX`
          : `No ${currency.word} rate from Textile FX right now`}
      </span>
    </div>
  );
}
