"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import { connect, type Eip1193, refused } from "@/lib/real/wallet";
import { discover, onReturn, type WalletOption } from "@/lib/real/wallets";

/** Why a wallet that was chosen is not connected. */
export type WalletProblem = "refused" | "closed" | "busy" | "failed";

export interface WalletPicker {
  /** The connected wallet. */
  wallet?: { provider: Eip1193; account: Address; name: string };
  /** The wallets this browser has. */
  options: WalletOption[];
  /** Whether the visitor is choosing one. */
  open: boolean;
  /** The option that has been asked and has not answered yet. */
  asking?: string;
  problem?: WalletProblem;
  show(): void;
  hide(): void;
  choose(option: WalletOption): void;
  /** Stops waiting for the wallet that was asked. */
  cancel(): void;
  disconnect(): void;
}

/** A wallet answers "already pending" when an earlier request is still open in it. */
const PENDING = -32002;

/**
 * Finds the wallets in the browser and connects the one the visitor picks. Waiting on a wallet always
 * has a way out: it can be cancelled, and a wallet that is closed without answering is noticed.
 */
export function useWallet(): WalletPicker {
  const [options, setOptions] = useState<WalletOption[]>([]);
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<string>();
  const [problem, setProblem] = useState<WalletProblem>();
  const [wallet, setWallet] = useState<WalletPicker["wallet"]>();
  /** Counts the attempts, so an answer is only ever acted on for the latest one. */
  const attempt = useRef(0);
  /** The attempt the page is still showing as waiting. A late refusal of any other is not news. */
  const waiting = useRef(0);

  useEffect(() => discover(window, setOptions), []);

  const stop = useCallback((why?: WalletProblem) => {
    waiting.current = 0;
    setAsking(undefined);
    setProblem(why);
  }, []);

  // Some wallets never answer when their window is simply closed. Coming back to the page is the sign.
  useEffect(() => (asking ? onReturn(window, () => stop("closed")) : undefined), [asking, stop]);

  const choose = useCallback((option: WalletOption) => {
    const mine = ++attempt.current;
    waiting.current = mine;
    setAsking(option.id);
    setProblem(undefined);
    connect(option.provider).then(
      (account) => {
        // An approval that arrives late, after the wait was given up, is still the visitor's yes.
        if (attempt.current !== mine) return;
        waiting.current = 0;
        setWallet({ provider: option.provider, account, name: option.name });
        setAsking(undefined);
        setProblem(undefined);
        setOpen(false);
      },
      (error) => {
        if (waiting.current !== mine) return;
        waiting.current = 0;
        setAsking(undefined);
        const code = (error as { code?: number } | undefined)?.code;
        setProblem(refused(error) ? "refused" : code === PENDING ? "busy" : "failed");
      },
    );
  }, []);

  const show = useCallback(() => {
    setProblem(undefined);
    setOpen(true);
  }, []);
  const hide = useCallback(() => {
    stop();
    setOpen(false);
  }, [stop]);
  const cancel = useCallback(() => stop(), [stop]);
  const disconnect = useCallback(() => {
    attempt.current++;
    setWallet(undefined);
  }, []);

  return { wallet, options, open, asking, problem, show, hide, choose, cancel, disconnect };
}
