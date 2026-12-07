import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discover, onReturn, type WalletOption } from "../src/lib/real/wallets";

const provider = (flags: Record<string, unknown> = {}) => ({ request: async () => null, ...flags });

/** A page that wallets announce themselves to, the way EIP-6963 has them do it. */
function page(ethereum?: object) {
  const target = new EventTarget() as EventTarget & { ethereum?: object };
  if (ethereum) target.ethereum = ethereum;
  const announce = (info: Record<string, unknown>, wallet: object = provider()) =>
    target.dispatchEvent(
      Object.assign(new Event("eip6963:announceProvider"), { detail: { info, provider: wallet } }),
    );
  return { target, announce };
}

describe("finding the wallets in a browser", () => {
  it("asks wallets to announce themselves", () => {
    const { target } = page();
    const asked = vi.fn();
    target.addEventListener("eip6963:requestProvider", asked);
    discover(target, () => {});
    expect(asked).toHaveBeenCalledOnce();
  });

  it("lists every wallet that announces itself, by name, with its own icon", () => {
    const { target, announce } = page();
    let found: WalletOption[] = [];
    discover(target, (wallets) => {
      found = wallets;
    });
    const okx = provider();
    announce({ uuid: "1", name: "MetaMask", rdns: "io.metamask", icon: "data:image/svg+xml;base64,AAAA" });
    announce(
      { uuid: "2", name: "OKX Wallet", rdns: "com.okex.wallet", icon: "data:image/png;base64,BBBB" },
      okx,
    );
    expect(found.map((wallet) => wallet.name)).toEqual(["MetaMask", "OKX Wallet"]);
    expect(found[0]?.icon).toBe("data:image/svg+xml;base64,AAAA");
    expect(found[1]?.provider).toBe(okx);
  });

  it("lists a wallet once however often it announces itself", () => {
    const { target, announce } = page();
    let found: WalletOption[] = [];
    discover(target, (wallets) => {
      found = wallets;
    });
    announce({ uuid: "1", name: "MetaMask", rdns: "io.metamask" });
    announce({ uuid: "9", name: "MetaMask", rdns: "io.metamask" });
    expect(found).toHaveLength(1);
  });

  it("does not load an icon from anywhere but the announcement itself", () => {
    const { target, announce } = page();
    let found: WalletOption[] = [];
    discover(target, (wallets) => {
      found = wallets;
    });
    announce({ uuid: "1", name: "Shady", rdns: "x.shady", icon: "https://tracker.example/pixel.png" });
    expect(found[0]?.icon).toBeUndefined();
  });

  it("falls back to the wallet the browser injected when none announces itself", () => {
    const injected = provider({ isOkxWallet: true, isMetaMask: true });
    const { target } = page(injected);
    let found: WalletOption[] = [];
    discover(target, (wallets) => {
      found = wallets;
    });
    expect(found).toEqual([{ id: "injected", name: "OKX Wallet", provider: injected }]);
  });

  it("names an injected wallet it does not recognise plainly", () => {
    const { target } = page(provider());
    let found: WalletOption[] = [];
    discover(target, (wallets) => {
      found = wallets;
    });
    expect(found[0]?.name).toBe("Browser wallet");
  });

  it("finds nothing in a browser with no wallet", () => {
    const { target } = page();
    let found: WalletOption[] | undefined;
    discover(target, (wallets) => {
      found = wallets;
    });
    expect(found).toEqual([]);
  });

  it("stops listening when asked to", () => {
    const { target, announce } = page();
    const found = vi.fn();
    const stop = discover(target, found);
    found.mockClear();
    stop();
    announce({ uuid: "1", name: "MetaMask", rdns: "io.metamask" });
    expect(found).not.toHaveBeenCalled();
  });
});

describe("a wallet that is closed without answering", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("is noticed a moment after the visitor is back on the page", () => {
    const target = new EventTarget();
    const back = vi.fn();
    onReturn(target, back, 2_000);
    target.dispatchEvent(new Event("blur"));
    target.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(1_999);
    expect(back).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(back).toHaveBeenCalledOnce();
  });

  it("is not assumed while the wallet has not taken the visitor away at all", () => {
    const back = vi.fn();
    onReturn(new EventTarget(), back, 2_000);
    vi.advanceTimersByTime(60_000);
    expect(back).not.toHaveBeenCalled();
  });

  it("is not assumed when the wallet takes the visitor away again, as it does to switch network", () => {
    const target = new EventTarget();
    const back = vi.fn();
    onReturn(target, back, 2_000);
    target.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(500);
    target.dispatchEvent(new Event("blur"));
    vi.advanceTimersByTime(10_000);
    expect(back).not.toHaveBeenCalled();
  });

  it("is no longer watched for once the wallet has answered", () => {
    const target = new EventTarget();
    const back = vi.fn();
    const stop = onReturn(target, back, 2_000);
    target.dispatchEvent(new Event("focus"));
    stop();
    vi.advanceTimersByTime(10_000);
    expect(back).not.toHaveBeenCalled();
  });
});
