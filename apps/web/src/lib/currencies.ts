/**
 * What a buyer can pay in and what a seller can be paid in, on Celo.
 *
 * Tickers are written without the ₮ sign: the display typeface has no glyph for it. Each token is
 * shown with its issuer's own icon, served from this site.
 */
export const CELO_ICON = "/tokens/celo.svg";

export const PAY_IN = [
  {
    id: "USDT",
    icon: "/tokens/usdt.png",
    name: "Tether",
    address: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e",
    /** The dollar Textile trades against local currencies. Other dollars are swapped into it first. */
    bridge: true,
  },
  {
    id: "USDC",
    icon: "/tokens/usdc.svg",
    name: "USD Coin",
    address: "0xcebA9300f2b948710d2653dD7B07f33A8B32118C",
    bridge: false,
  },
  {
    id: "USAT",
    icon: "/tokens/usat.png",
    name: "Tether America",
    address: "0xD2ab3C9A02DBBAB236BfEC45D1d755DF4267F771",
    bridge: false,
  },
] as const;

export const PAY_OUT = [
  {
    id: "cNGN",
    icon: "/tokens/cngn.png",
    sign: "₦",
    name: "Naira",
    /** How the currency reads in a sentence: "paid in naira". */
    word: "naira",
    city: "Lagos",
    decimals: 6,
    address: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f",
  },
  {
    id: "IDRX",
    icon: "/tokens/idrx.png",
    sign: "Rp",
    name: "Rupiah",
    word: "rupiah",
    city: "Jakarta",
    decimals: 2,
    address: "0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22",
  },
  {
    id: "wARS",
    icon: "/tokens/wars.png",
    sign: "AR$",
    name: "Peso",
    word: "pesos",
    city: "Buenos Aires",
    decimals: 18,
    address: "0x0DC4F92879B7670e5f4e4e6e3c801D229129D90D",
  },
  {
    id: "wBRL",
    icon: "/tokens/wbrl.png",
    sign: "R$",
    name: "Real",
    word: "reais",
    city: "São Paulo",
    decimals: 18,
    address: "0xD76f5Faf6888e24D9F04Bf92a0c8B921FE4390e0",
  },
] as const;

export type PayIn = (typeof PAY_IN)[number];
export type PayOut = (typeof PAY_OUT)[number];
export type PayInId = PayIn["id"];
export type PayOutId = PayOut["id"];

export const payIn = (id: PayInId): PayIn => PAY_IN.find((token) => token.id === id) ?? PAY_IN[0];
export const payOut = (id: PayOutId): PayOut => PAY_OUT.find((currency) => currency.id === id) ?? PAY_OUT[0];

/** One conversion on the way from what the buyer paid to what the seller receives. */
export interface Leg {
  from: PayInId;
  to: PayInId | PayOutId;
  venue: "Uniswap pool" | "Textile FX";
}

/**
 * The conversions a seller's payout account makes. Textile prices local currencies against USDT only,
 * so any other dollar is first swapped into USDT in a pool. Neither side has to do anything.
 */
export function routeFor(from: PayInId, to: PayOutId): Leg[] {
  const sell: Leg = { from: "USDT", to, venue: "Textile FX" };
  return payIn(from).bridge ? [sell] : [{ from, to: "USDT", venue: "Uniswap pool" }, sell];
}
