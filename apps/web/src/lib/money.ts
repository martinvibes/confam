/**
 * Money formatting for the two currencies Confam shows.
 *
 * Amounts are token base units as bigints. USD₮ and cNGN on Celo both use 6 decimals. Nothing here
 * uses floating point, and display always truncates: the interface never shows more than was paid.
 */

const UNIT = 1_000_000n;

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** "0.8240" for 824,000 base units. */
export function formatUsdt(amount: bigint, fractionDigits = 4): string {
  const scale = 10n ** BigInt(6 - fractionDigits);
  const whole = group((amount / UNIT).toString());
  if (fractionDigits === 0) return whole;
  const fraction = (amount % UNIT) / scale;
  return `${whole}.${fraction.toString().padStart(fractionDigits, "0")}`;
}

/** Naira and kobo, kept apart so the interface can set the kobo smaller. */
export function formatNaira(amount: bigint): { whole: string; kobo: string } {
  const whole = amount / UNIT;
  const kobo = (amount % UNIT) / 10_000n;
  return { whole: group(whole.toString()), kobo: kobo.toString().padStart(2, "0") };
}

/**
 * The naira a dollar amount buys at a quoted rate.
 * @param cngnPerUsdt cNGN base units bought by 1.000000 USD₮, as Textile quotes it.
 */
export function nairaFor(usdt: bigint, cngnPerUsdt: bigint): bigint {
  return (usdt * cngnPerUsdt) / UNIT;
}

/** "1,445.29" naira per dollar. */
export function formatRate(cngnPerUsdt: bigint): string {
  const { whole, kobo } = formatNaira(cngnPerUsdt);
  return `${whole}.${kobo}`;
}
