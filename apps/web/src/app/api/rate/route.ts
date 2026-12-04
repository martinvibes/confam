import { getRate } from "@/lib/rate";

/**
 * The rates for every payout currency, as `next dev` serves them.
 *
 * The built site is static files, and a static file cannot be live. In production `server/main.ts`
 * answers this same path with the same `getRate`, and the copy the build writes here is never served.
 */
export const dynamic = "force-static";

export async function GET() {
  return Response.json(await getRate());
}
