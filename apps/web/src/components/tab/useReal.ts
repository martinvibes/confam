"use client";

import { type Dispatch, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import { payIn } from "@/lib/currencies";
import { formatLocal, formatUsdt } from "@/lib/money";
import { type Blocker, blocker, depositFor, ordersFrom } from "@/lib/real/plan";
import { readSeller, requestSettlement, type SellerInfo, type TokenPath } from "@/lib/real/seller";
import { connect, type Eip1193, injected, refused, watch } from "@/lib/real/wallet";
import { remaining, type TabAction, type TabState, unpaid } from "@/lib/tab-machine";
import type { useToast } from "../Toasts";
import { BURST } from "./usePractice";

type RealTab = import("@/lib/real/session").RealTab;

/** What is on a real tab until the seller's menu has been read. */
const DEFAULT_DEPOSIT = 1_200_000n;
const ONE_DOLLAR = 1_000_000n;
/** When the agent usually reaches each step of a settlement. The page cannot see inside the run. */
const SWAP_AFTER_MS = 3_500;
const SELL_AFTER_MS = 6_500;

export type SellerState =
  | { status: "unknown" }
  | { status: "loading" }
  | { status: "ready"; info: SellerInfo }
  | { status: "resting"; info: SellerInfo }
  | { status: "unreachable" };

export interface Real {
  seller: SellerState;
  account?: Address;
  connecting: boolean;
  /** Why the wallet cannot be used: there is none, or it said no. */
  walletProblem?: "none" | "refused" | "failed";
  /** Why the connected wallet cannot open this tab. */
  blocker?: Blocker;
  /** What is still on a tab this wallet opened on an earlier visit and never closed. Zero when there is none. */
  leftover: bigint;
  closingLeftover: boolean;
  /** Whether everything is in place to open a tab. */
  canOpen: boolean;
  /** Switches the page to real money, reading the seller's menu first. */
  enter(): void;
  connect(): void;
  disconnect(): void;
  closeLeftover(): void;
}

const tokenPath = (state: TabState): TokenPath => (state.payIn === "USDT" ? "usdt" : "usdc");
const local = (amount: bigint) => {
  const { whole, cents } = formatLocal(amount, 6);
  return `₦${whole}.${cents}`;
};

/**
 * Runs a tab with real money: the visitor's wallet makes the deposit, each request is paid to the
 * hosted seller with a signature, the seller's agent settles on Celo mainnet, and the refund comes
 * back to the wallet. Every step here is the real thing or it is reported as failed.
 */
export function useReal(
  state: TabState,
  dispatch: Dispatch<TabAction>,
  latest: RefObject<TabState>,
  notify: ReturnType<typeof useToast>,
): Real {
  const on = state.mode === "real";
  const [seller, setSeller] = useState<SellerState>({ status: "unknown" });
  const [wallet, setWallet] = useState<{ provider: Eip1193; account: Address }>();
  const [connecting, setConnecting] = useState(false);
  const [walletProblem, setWalletProblem] = useState<Real["walletProblem"]>();
  const [gas, setGas] = useState<bigint>();
  const [leftover, setLeftover] = useState(0n);
  const [closingLeftover, setClosingLeftover] = useState(false);
  const tab = useRef<{ key: string; tab: RealTab }>(undefined);

  const info = seller.status === "ready" || seller.status === "resting" ? seller.info : undefined;
  const path = tokenPath(state);
  const token = payIn(state.payIn);
  const account = wallet?.account;
  const provider = wallet?.provider;

  const loadSeller = useCallback(async (): Promise<SellerInfo | undefined> => {
    setSeller((now) =>
      now.status === "unknown" || now.status === "unreachable" ? { status: "loading" } : now,
    );
    try {
      const read = await readSeller();
      setSeller({ status: read.ready ? "ready" : "resting", info: read });
      return read;
    } catch {
      setSeller({ status: "unreachable" });
      return undefined;
    }
  }, []);

  const enter = useCallback(() => {
    void loadSeller().then((read) => {
      dispatch({
        type: "mode",
        mode: "real",
        deposit: read ? depositFor(read.menu, BURST) : DEFAULT_DEPOSIT,
      });
    });
  }, [loadSeller, dispatch]);

  const disconnect = useCallback(() => {
    setWallet(undefined);
    setGas(undefined);
    setLeftover(0n);
    tab.current = undefined;
    dispatch({ type: "wallet", balance: 0n });
  }, [dispatch]);

  const connectWallet = useCallback(() => {
    const found = injected();
    if (!found) {
      setWalletProblem("none");
      return;
    }
    setConnecting(true);
    setWalletProblem(undefined);
    connect(found)
      .then((address) => setWallet({ provider: found, account: address }))
      .catch((error) => setWalletProblem(refused(error) ? "refused" : "failed"))
      .finally(() => setConnecting(false));
  }, []);

  // A wallet that changes account or network under an open page is a different wallet.
  useEffect(() => (provider ? watch(provider, disconnect) : undefined), [provider, disconnect]);

  // The tab for this wallet and token, made on first use so the kit only loads for real money.
  const session = useCallback(async (): Promise<RealTab> => {
    if (!provider || !account || !info) throw new Error("No wallet is connected.");
    const key = `${account}:${path}`;
    if (tab.current?.key !== key) {
      const { realTab } = await import("@/lib/real/session");
      tab.current = {
        key,
        tab: realTab({
          provider,
          payer: account,
          token: path,
          seller: info,
          deposit: latest.current.deposit,
        }),
      };
    }
    return tab.current.tab;
  }, [provider, account, info, path, latest]);

  // The steps below move money, so each runs once per phase and never again because something else
  // on the page changed. They reach the session through a ref for that reason.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const menu = useRef(info?.menu);
  menu.current = info?.menu;

  // What the wallet holds, read whenever it could have changed: on connecting, on choosing a token,
  // and once a tab has closed. If this browser has the key of an earlier tab, the chain is also asked
  // whether money is still on it: a deposit must never be lost to a closed page.
  const atRest = state.phase === "idle" || state.phase === "closed";
  const tokenAddress = token.address;
  const known = Boolean(info);
  useEffect(() => {
    if (!on || !provider || !account || !atRest) return;
    let stale = false;
    import("@/lib/real/session")
      .then(async ({ balances, hasSavedTab }) => {
        const earlier =
          known && hasSavedTab(account, path)
            ? sessionRef
                .current()
                .then((real) => real.left())
                .catch(() => 0n)
            : 0n;
        return Promise.all([balances(provider, account, tokenAddress), earlier]);
      })
      .then(([{ dollars, gas: celo }, left]) => {
        if (stale) return;
        dispatch({ type: "wallet", balance: dollars });
        setGas(celo);
        setLeftover(left);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [on, provider, account, atRest, known, path, tokenAddress, dispatch]);

  // Opening: one deposit from the visitor's wallet. The wallet asks to allow the amount, then to send it.
  const opening = on && state.phase === "opening";
  useEffect(() => {
    if (!opening) return;
    sessionRef
      .current()
      .then((real) => real.open())
      .then((hash) => {
        dispatch({ type: "opened", hash });
        const now = latest.current;
        notify(
          "success",
          "Tab opened.",
          `${formatUsdt(now.deposit, 2)} ${now.payIn} of yours is on it, on Celo.`,
        );
      })
      .catch((error) => {
        tab.current = undefined;
        dispatch({ type: "open_failed", code: refused(error) ? "wallet_refused" : "open_failed" });
      });
  }, [opening, dispatch, latest, notify]);

  // Working: real requests to the seller, each paid with a signature for the new running total.
  const working = on && state.phase === "working";
  useEffect(() => {
    if (!working) return;
    let cancelled = false;
    (async () => {
      const start = latest.current;
      let owed = start.owed;
      try {
        const real = await sessionRef.current();
        for (const order of ordersFrom(menu.current ?? [], start.count, BURST)) {
          if (cancelled) return;
          const bought = { type: "request" as const, item: order.item, price: order.price, signature: "" };
          // Past the deposit the tab refuses the request itself, so it is never sent.
          if (owed + order.price > start.deposit) return dispatch(bought);
          await real.buy(order.slug);
          owed += order.price;
          dispatch(bought);
        }
        dispatch({ type: "rest" });
      } catch {
        dispatch({ type: "work_failed" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [working, dispatch, latest]);

  // Paying: the seller's agent claims, swaps if it has to, sells for naira and sends it to the seller.
  const paying = on && state.phase === "paying";
  useEffect(() => {
    if (!paying) return;
    const before = latest.current;
    const due = unpaid(before);
    const timers = [
      ...(payIn(before.payIn).bridge
        ? []
        : [setTimeout(() => dispatch({ type: "step", step: "swap" }), SWAP_AFTER_MS)]),
      setTimeout(() => dispatch({ type: "step", step: "sell" }), SELL_AFTER_MS),
    ];
    requestSettlement()
      .then((settlement) => {
        const sent = settlement.receipt?.transactions ?? [];
        const payout = settlement.receipt?.payout;
        if (!payout) {
          dispatch({ type: "pay_held", sent });
          return;
        }
        const spent = BigInt(payout.spent);
        const received = BigInt(payout.received);
        // One run settles every open tab. When others were in it, this tab's share is its part of the dollars.
        const share = spent > (due * 102n) / 100n ? (received * due) / spent : received;
        const perDollar = spent > 0n ? (received * ONE_DOLLAR) / spent : 0n;
        dispatch({ type: "paid", local: share, perDollar, sent });
        notify(
          "success",
          `Paid ${local(share)} to the seller.`,
          `${formatUsdt(due, 2)} ${before.payIn} at ${local(perDollar)} per dollar, on Celo mainnet.`,
        );
      })
      .catch(() => dispatch({ type: "pay_failed", code: "settle_failed" }))
      .finally(() => timers.forEach(clearTimeout));
    return () => timers.forEach(clearTimeout);
  }, [paying, dispatch, latest, notify]);

  // Closing: the seller signs off on the total and what was not spent goes back to the wallet.
  const closing = on && state.phase === "closing";
  useEffect(() => {
    if (!closing) return;
    const before = latest.current;
    sessionRef
      .current()
      .then((real) => real.close())
      .then((hash) => {
        tab.current = undefined;
        dispatch({ type: "closed", hash });
        notify(
          "success",
          "Tab closed.",
          `${formatUsdt(remaining(before), 2)} ${before.payIn} is back in your wallet.`,
        );
      })
      .catch(() => dispatch({ type: "close_failed" }));
  }, [closing, dispatch, latest, notify]);

  const closeLeftover = useCallback(() => {
    setClosingLeftover(true);
    session()
      .then((real) => real.close())
      .then(() => {
        tab.current = undefined;
        setLeftover(0n);
        notify("success", "Earlier tab closed.", "What was not spent is back in your wallet.");
        if (provider && account) {
          void import("@/lib/real/session")
            .then(({ balances }) => balances(provider, account, tokenAddress))
            .then(({ dollars }) => dispatch({ type: "wallet", balance: dollars }))
            .catch(() => {});
        }
      })
      .catch(() => {
        notify(
          "error",
          "The earlier tab did not close.",
          "The money on it is still yours. Try again in a moment.",
        );
      })
      .finally(() => setClosingLeftover(false));
  }, [session, notify, provider, account, tokenAddress, dispatch]);

  const cannot =
    account && gas !== undefined
      ? blocker({ balance: state.wallet, gas, deposit: state.deposit })
      : undefined;

  return {
    seller,
    account,
    connecting,
    walletProblem,
    blocker: cannot,
    leftover,
    closingLeftover,
    canOpen: Boolean(account) && seller.status === "ready" && gas !== undefined && !cannot && leftover === 0n,
    enter,
    connect: connectWallet,
    disconnect,
    closeLeftover,
  };
}
