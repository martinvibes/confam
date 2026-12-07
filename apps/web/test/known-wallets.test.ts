import { describe, expect, it } from "vitest";
import { iconOf, notFound } from "../src/lib/real/known-wallets";
import type { WalletOption } from "../src/lib/real/wallets";

const provider = { request: async () => null };
const option = (id: string, name: string, icon?: string): WalletOption => ({
  id,
  name,
  provider,
  ...(icon ? { icon } : {}),
});

describe("a wallet's icon", () => {
  it("is the one the wallet announced itself with", () => {
    expect(iconOf(option("io.metamask", "MetaMask", "data:image/png;base64,AAAA"))).toBe(
      "data:image/png;base64,AAAA",
    );
  });

  it("is the wallet's own logo when it announced none", () => {
    expect(iconOf(option("com.okex.wallet", "OKX Wallet"))).toBe("/wallets/okx.svg");
  });

  it("is found by name for a wallet that was only injected", () => {
    expect(iconOf(option("injected", "MetaMask"))).toBe("/wallets/metamask.svg");
    expect(iconOf(option("injected", "OKX Wallet"))).toBe("/wallets/okx.svg");
  });

  it("is left out for a wallet nobody has a logo for", () => {
    expect(iconOf(option("injected", "Browser wallet"))).toBeUndefined();
  });
});

describe("wallets the browser does not have", () => {
  it("are all the well-known ones when none is installed", () => {
    expect(notFound([]).map((wallet) => wallet.name)).toEqual([
      "MetaMask",
      "OKX Wallet",
      "Rabby",
      "Coinbase Wallet",
      "Trust Wallet",
      "Valora",
    ]);
  });

  it("leave out the ones that are installed, however they were found", () => {
    const names = notFound([option("io.metamask", "MetaMask"), option("injected", "OKX Wallet")]).map(
      (wallet) => wallet.name,
    );
    expect(names).not.toContain("MetaMask");
    expect(names).not.toContain("OKX Wallet");
    expect(names).toContain("Rabby");
  });

  it("each say where to get the wallet, over https", () => {
    for (const wallet of notFound([])) {
      expect(wallet.url).toMatch(/^https:\/\//);
      expect(wallet.icon).toMatch(/^\/wallets\/[a-z]+\.svg$/);
    }
  });
});
