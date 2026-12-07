/**
 * The wallets most people have, with their own logos and where to get them.
 *
 * A wallet's announcement carries its icon, and that one is used when there is one. This list covers
 * a wallet that was only injected, and the ones a visitor does not have yet.
 */
import type { WalletOption } from "./wallets";

export interface KnownWallet {
  name: string;
  icon: string;
  /** Where to install it. */
  url: string;
  /** The identifiers it announces itself with. */
  rdns: string[];
}

export const KNOWN_WALLETS: KnownWallet[] = [
  {
    name: "MetaMask",
    icon: "/wallets/metamask.svg",
    url: "https://metamask.io/download",
    rdns: ["io.metamask"],
  },
  {
    name: "OKX Wallet",
    icon: "/wallets/okx.svg",
    url: "https://web3.okx.com/download",
    rdns: ["com.okex.wallet"],
  },
  { name: "Rabby", icon: "/wallets/rabby.svg", url: "https://rabby.io", rdns: ["io.rabby"] },
  {
    name: "Coinbase Wallet",
    icon: "/wallets/coinbase.svg",
    url: "https://www.coinbase.com/wallet/downloads",
    rdns: ["com.coinbase.wallet"],
  },
  {
    name: "Trust Wallet",
    icon: "/wallets/trust.svg",
    url: "https://trustwallet.com/download",
    rdns: ["com.trustwallet.app"],
  },
  { name: "Valora", icon: "/wallets/valora.svg", url: "https://valora.xyz", rdns: ["xyz.valora"] },
];

const known = (option: WalletOption): KnownWallet | undefined =>
  KNOWN_WALLETS.find((wallet) => wallet.rdns.includes(option.id) || wallet.name === option.name);

/** The icon to show for a wallet in this browser: its own, or the logo of the wallet it is. */
export const iconOf = (option: WalletOption): string | undefined => option.icon ?? known(option)?.icon;

/** The well-known wallets this browser does not have. */
export function notFound(options: WalletOption[]): KnownWallet[] {
  const have = new Set(options.map(known));
  return KNOWN_WALLETS.filter((wallet) => !have.has(wallet));
}
