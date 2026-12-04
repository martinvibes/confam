import { CELO } from "./config";

/** What one dollar buys in naira, as Textile FX previews it. */
export interface Rate {
  /** cNGN base units bought by 1.000000 USD₮, as a decimal string so it survives JSON. */
  cngnPerUsdt: string;
  /** When the figure was read, ISO 8601. */
  asOf: string;
  /** True when Textile could not be reached and this is the last figure known to the app. */
  stale: boolean;
}

const PREVIEW_URL = "https://api.textilecredit.com/v2/rfq/preview";

/** Read on 4 December 2026. Shown, marked as not live, only when Textile cannot be reached. */
const LAST_KNOWN: Rate = { cngnPerUsdt: "1445298303", asOf: "2026-12-04T07:40:00.000Z", stale: true };

/**
 * The live USD₮ to cNGN rate from Textile's preview endpoint, which is free and needs no key.
 * A preview is indicative: a firm quote at payout time can differ slightly.
 */
export async function getRate(): Promise<Rate> {
  try {
    const response = await fetch(PREVIEW_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chainId: CELO.chainId,
        sellToken: CELO.usdt,
        buyToken: CELO.cngn,
        sellAmount: "1000000",
      }),
      signal: AbortSignal.timeout(8_000),
      next: { revalidate: 15 },
    });
    const payload = (await response.json()) as { data?: { status?: string; buyAmount?: string } };
    const buyAmount = payload.data?.buyAmount;
    if (!response.ok || payload.data?.status !== "preview" || !buyAmount || !/^\d+$/.test(buyAmount)) {
      return LAST_KNOWN;
    }
    return { cngnPerUsdt: buyAmount, asOf: new Date().toISOString(), stale: false };
  } catch {
    return LAST_KNOWN;
  }
}
