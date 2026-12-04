"use client";

import { useAnimatedNumber } from "../useAnimatedNumber";

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** Base units of a token as hundredths of one whole unit, truncated. */
export function hundredths(amount: bigint, decimals: number): number {
  return Number(decimals >= 2 ? amount / 10n ** BigInt(decimals - 2) : amount * 100n);
}

/** A money figure that counts towards its new value when it changes. Takes hundredths of a unit. */
export function Amount({ value, sign = "" }: { value: number; sign?: string }) {
  const shown = Math.floor(useAnimatedNumber(value, 650));
  const whole = Math.floor(shown / 100);
  const cents = String(shown % 100).padStart(2, "0");
  return (
    <span className="amount-figure">
      {sign}
      {group(String(whole))}
      <span className="cents">.{cents}</span>
    </span>
  );
}
