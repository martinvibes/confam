import { getRate } from "@/lib/rate";

export const revalidate = 15;

/** The live naira rate, for the header chip, the hero figure and the console. */
export async function GET() {
  const rate = await getRate();
  return Response.json(rate, {
    headers: { "cache-control": "public, max-age=10, stale-while-revalidate=30" },
  });
}
