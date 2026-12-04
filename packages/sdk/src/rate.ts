/**
 * Exchange-rate arithmetic shared by the settlement agent and the `PayoutAccount` contract.
 *
 * A rate is the number of payout-token base units received per input-token base unit, scaled by 1e18
 * ("wad"). It is expressed in base units, so a rate is only meaningful for a given pair of tokens.
 * USD₮ and cNGN on Celo both use 6 decimals, which makes the base-unit rate equal the familiar
 * "naira per dollar" figure.
 */

export const WAD = 10n ** 18n;

/** The rate achieved by a swap that spent `spent` and received `received`. */
export function rateWad(spent: bigint, received: bigint): bigint {
  if (spent <= 0n) throw new Error("cannot compute a rate: nothing was spent");
  return (received * WAD) / spent;
}

/** Parses a positive decimal string such as "1447.36" into a wad, without floating point. */
export function parseRateWad(rate: string): bigint {
  if (!/^\d+(\.\d+)?$/.test(rate)) throw new Error(`invalid rate "${rate}": expected a positive decimal`);
  const [whole = "0", fraction = ""] = rate.split(".");
  if (fraction.length > 18) throw new Error(`invalid rate "${rate}": more than 18 decimal places`);
  const wad = BigInt(whole) * WAD + BigInt(fraction.padEnd(18, "0"));
  if (wad === 0n) throw new Error(`invalid rate "${rate}": must be greater than zero`);
  return wad;
}

/**
 * A rate floor `toleranceBps` below the market rate.
 *
 * The floor is the security boundary for a seller's operator key: its worst case is converting at
 * exactly the floor. A tight tolerance limits that loss; too tight, and ordinary price movement
 * blocks payouts.
 */
export function floorFromMarket(marketRateWad: bigint, toleranceBps: number): bigint {
  if (!Number.isInteger(toleranceBps) || toleranceBps < 0 || toleranceBps >= 10_000) {
    throw new Error(`invalid tolerance ${toleranceBps}: expected whole basis points from 0 to 9999`);
  }
  return (marketRateWad * BigInt(10_000 - toleranceBps)) / 10_000n;
}

/**
 * A route floor for `PayoutAccount`, from a rate quoted the way people say it ("1,400 naira per dollar").
 *
 * The contract compares base units, so the quoted rate is scaled by the difference in the two tokens'
 * decimals. USD₮ to cNGN (6 and 6) needs no scaling; USD₮ to IDRX (6 and 2) divides by 10,000.
 */
export function routeFloorWad(
  rate: string,
  tokenIn: { decimals: number },
  tokenOut: { decimals: number },
): bigint {
  const quoted = parseRateWad(rate);
  const shift = tokenOut.decimals - tokenIn.decimals;
  if (shift >= 0) return quoted * 10n ** BigInt(shift);
  // Round up, so the stored floor is never looser than the rate the seller asked for.
  const divisor = 10n ** BigInt(-shift);
  return (quoted + divisor - 1n) / divisor;
}

/** The check `PayoutAccount` applies onchain: `received * 1e18 >= spent * floor`. */
export function meetsFloor(spent: bigint, received: bigint, floorWad: bigint): boolean {
  return received * WAD >= spent * floorWad;
}

/** Formats a wad rate for display, for example "1,447.36". Truncates; does not round. */
export function formatRate(rate: bigint, fractionDigits = 2): string {
  const scale = 10n ** BigInt(18 - fractionDigits);
  const scaled = rate / scale;
  const divisor = 10n ** BigInt(fractionDigits);
  const whole = (scaled / divisor).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (fractionDigits === 0) return whole;
  return `${whole}.${(scaled % divisor).toString().padStart(fractionDigits, "0")}`;
}
