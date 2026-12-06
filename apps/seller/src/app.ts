import { type Context, Hono, type MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import type { RateLimiter } from "./rate-limit";

/** One thing on the seller's menu. */
export interface MenuItem {
  /** The last part of the path: `/tab/usdc/<slug>`. */
  slug: string;
  item: string;
  /** Dollars per request, in base units. */
  price: bigint;
  answer: () => Promise<Record<string, unknown>>;
}

export interface AppOptions {
  /** What a buyer needs to know before opening a tab. */
  info: () => Promise<unknown>;
  /** The x402 payment check in front of everything under `/tab`. */
  paid: MiddlewareHandler;
  menu: readonly MenuItem[];
  /** Path names of the tokens buyers can pay in, such as `usdc`. A tab is in one token. */
  tokens: readonly string[];
  /** Runs the settlement agent for a visitor. */
  settle: () => Promise<unknown>;
  /** Sites whose pages may call this API from a browser, or `*` for any. */
  origins: readonly string[] | "*";
  limits: { settle: RateLimiter; requests: RateLimiter };
}

/**
 * x402's headers. A browser on another origin can only send and read them if CORS names them. The
 * official client also sends `Access-Control-Expose-Headers` on every paid request, so it is allowed too.
 */
const PAYMENT_REQUEST_HEADERS = [
  "PAYMENT-SIGNATURE",
  "X-PAYMENT",
  "Access-Control-Expose-Headers",
  "Content-Type",
];
const PAYMENT_RESPONSE_HEADERS = ["PAYMENT-REQUIRED", "PAYMENT-RESPONSE", "X-PAYMENT-RESPONSE"];

/** The address a request came from. The host's proxy puts the caller first in `x-forwarded-for`. */
const caller = (c: Context): string => c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "direct";
const firstLine = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "Unknown error";

/**
 * The seller's HTTP API: a menu of paid requests on x402 tabs, and a way to ask the seller's
 * settlement agent to claim what is owed and pay it out.
 */
export function createApp(options: AppOptions): Hono {
  const { info, paid, menu, tokens, settle, origins, limits } = options;
  const app = new Hono();

  // CORS goes first so that a 402 carries it too: the offer is in that response's headers.
  app.use(
    cors({
      origin: origins === "*" ? "*" : [...origins],
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: PAYMENT_REQUEST_HEADERS,
      exposeHeaders: PAYMENT_RESPONSE_HEADERS,
      maxAge: 600,
    }),
  );

  const limited =
    (limit: RateLimiter): MiddlewareHandler =>
    async (c, next) => {
      if (limit(caller(c))) return next();
      return c.json({ error: "Too many requests from this address. Try again in a minute." }, 429);
    };

  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/info", async (c) => c.json(await info(), 200, { "Cache-Control": "no-store" }));

  app.use("/tab/*", limited(limits.requests), paid);
  app.get("/tab/:token/:slug", async (c) => {
    const bought = menu.find((entry) => entry.slug === c.req.param("slug"));
    if (!bought || !tokens.includes(c.req.param("token"))) return c.json({ error: "Not on the menu." }, 404);
    try {
      return c.json({ item: bought.item, ...(await bought.answer()) });
    } catch (error) {
      // An answer the seller cannot give is not charged: the payment check only settles a success.
      return c.json({ error: firstLine(error) }, 503);
    }
  });

  app.post("/settle", limited(limits.settle), async (c) => {
    try {
      return c.json(await settle(), 200, { "Cache-Control": "no-store" });
    } catch (error) {
      return c.json({ error: firstLine(error) }, 502);
    }
  });

  return app;
}
