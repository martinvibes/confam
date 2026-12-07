"use client";

import { ArrowUpRight } from "lucide-react";
import { explorerTransaction } from "@/lib/config";
import { CELO_ICON } from "@/lib/currencies";
import type { Receipt, ReceiptStep } from "@/lib/tab-machine";
import { TokenIcon } from "../TokenIcon";

const WHAT: Record<ReceiptStep, { label: string; by: string }> = {
  deposit: { label: "Deposit onto the tab", by: "Your wallet" },
  claim: { label: "Claim what the seller is owed", by: "Seller's agent" },
  collect: { label: "Collect into the seller's account", by: "Seller's agent" },
  exchange: { label: "Swap to USDT in a Uniswap pool", by: "Seller's agent" },
  payout: { label: "Sell for naira on Textile FX and pay the seller", by: "Seller's agent" },
  refund: { label: "Refund what was not spent", by: "Seller's agent" },
};

/** Every transaction a real tab sent, each linked to the explorer. This is the proof it happened. */
export function Receipts({ receipts }: { receipts: Receipt[] }) {
  if (receipts.length === 0) return null;
  return (
    <div className="receipts">
      <h3>
        <TokenIcon src={CELO_ICON} size={18} />
        On Celo mainnet
      </h3>
      <ol>
        {receipts.map((receipt) => (
          <li key={receipt.hash}>
            <span className="receipt-what">{WHAT[receipt.step].label}</span>
            <span className="receipt-by">{WHAT[receipt.step].by}</span>
            <a
              className="link mono"
              href={explorerTransaction(receipt.hash)}
              target="_blank"
              rel="noreferrer"
            >
              {receipt.hash.slice(0, 10)}…
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}
