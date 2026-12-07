"use client";

import { ArrowUpRight, ChevronRight, LoaderCircle, TriangleAlert, Wallet, X } from "lucide-react";
import { type MouseEvent, useEffect, useRef } from "react";
import { iconOf, notFound } from "@/lib/real/known-wallets";
import type { WalletPicker, WalletProblem } from "./useWallet";

const PROBLEMS: Record<WalletProblem, { title: string; body: string }> = {
  refused: {
    title: "You declined in your wallet.",
    body: "Nothing was shared. Choose it again whenever you like.",
  },
  closed: {
    title: "The wallet closed before it answered.",
    body: "Nothing was shared. Choose it again to try once more.",
  },
  busy: {
    title: "Your wallet already has a request open.",
    body: "Open the wallet, answer or dismiss what it is asking, then choose it again.",
  },
  failed: {
    title: "The wallet did not connect.",
    body: "It could not share an account or switch to Celo. Open it and try again.",
  },
};

/** Where the visitor picks which of their wallets to connect, and sees what it is waiting for. */
export function WalletModal({ picker, needs }: { picker: WalletPicker; needs: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { open, options, asking, problem, hide } = picker;

  // A native dialog keeps focus inside itself and closes on Escape, which then reports through onClose.
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) node.showModal();
    if (!open && node.open) node.close();
  }, [open]);

  const onBackdrop = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === dialog.current) hide();
  };
  const said = problem ? PROBLEMS[problem] : undefined;
  const others = notFound(options);

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape already closes a dialog; the click is only for its backdrop.
    <dialog
      ref={dialog}
      className="wallet-modal"
      aria-labelledby="wallet-modal-title"
      onClose={hide}
      onClick={onBackdrop}
    >
      <div className="wallet-modal-box">
        <header>
          <h3 id="wallet-modal-title">Connect a wallet</h3>
          <button type="button" className="icon-btn" onClick={hide} aria-label="Close">
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <p className="wallet-modal-lede">
          Choose the wallet that holds your dollars on Celo. Connecting only shares its address. Nothing is
          spent until you open a tab.
        </p>

        {options.length > 0 ? (
          <ul className="wallet-list">
            {options.map((option) => {
              const waiting = asking === option.id;
              const icon = iconOf(option);
              return (
                <li key={option.id}>
                  <button
                    type="button"
                    className="wallet-option"
                    data-waiting={waiting}
                    disabled={asking !== undefined}
                    onClick={() => picker.choose(option)}
                  >
                    {icon ? (
                      // biome-ignore lint/performance/noImgElement: the wallet's own icon, announced by it or served from this site.
                      <img src={icon} alt="" width={40} height={40} />
                    ) : (
                      <span className="wallet-mark">
                        <Wallet size={20} aria-hidden="true" />
                      </span>
                    )}
                    <span className="wallet-name">
                      <b>{option.name}</b>
                      <small>
                        {waiting ? "Waiting for you to approve in the wallet" : "Found in this browser"}
                      </small>
                    </span>
                    {waiting ? (
                      <LoaderCircle size={18} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <ChevronRight size={18} aria-hidden="true" />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="wallet-empty">
            <Wallet size={22} aria-hidden="true" />
            <p>
              <b>No wallet found in this browser.</b> Get one below, or open this page in the browser of a
              wallet app. Practice mode needs no wallet.
            </p>
          </div>
        )}

        {asking ? (
          <button type="button" className="btn btn-ghost wallet-cancel" onClick={picker.cancel}>
            Cancel
          </button>
        ) : null}

        {said ? (
          <p className="wallet-modal-problem" role="alert">
            <TriangleAlert size={18} aria-hidden="true" />
            <span>
              <b>{said.title}</b> {said.body}
            </span>
          </p>
        ) : null}

        {others.length > 0 && !asking ? (
          <div className="wallet-others">
            <h4>{options.length > 0 ? "Other wallets" : "Get a wallet"}</h4>
            <ul>
              {others.map((wallet) => (
                <li key={wallet.name}>
                  <a href={wallet.url} target="_blank" rel="noreferrer">
                    {/* biome-ignore lint/performance/noImgElement: a small logo served from this site. */}
                    <img src={wallet.icon} alt="" width={28} height={28} />
                    <span>{wallet.name}</span>
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <p className="wallet-modal-foot">The tab needs {needs} and a little CELO for gas.</p>
      </div>
    </dialog>
  );
}
