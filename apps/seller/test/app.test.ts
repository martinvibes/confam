import type { MiddlewareHandler } from "hono";
import { expect, test } from "vitest";
import { type AppOptions, createApp } from "../src/app";
import { rateLimiter } from "../src/rate-limit";

const SITE = "https://confam.example";
const passes: MiddlewareHandler = (_c, next) => next();
const demandsPayment: MiddlewareHandler = async (c) => c.json({}, 402, { "PAYMENT-REQUIRED": "offer" });

function app(overrides: Partial<AppOptions> = {}) {
  return createApp({
    info: async () => ({ ready: true, agent: "0xagent" }),
    paid: passes,
    menu: [
      { slug: "naira", item: "Naira rate, right now", price: 50_000n, answer: async () => ({ rate: 1 }) },
    ],
    tokens: ["usdc", "usdt"],
    settle: async () => ({ status: "waiting", owed: "0", minimum: "1000000" }),
    origins: [SITE],
    limits: {
      settle: rateLimiter({ limit: 2, windowMs: 60_000 }),
      requests: rateLimiter({ limit: 100, windowMs: 60_000 }),
    },
    ...overrides,
  });
}

test("says it is up", async () => {
  const response = await app().request("/health");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});

test("tells the site what it needs to open a tab", async () => {
  const response = await app().request("/info");
  expect(await response.json()).toEqual({ ready: true, agent: "0xagent" });
  expect(response.headers.get("cache-control")).toBe("no-store");
});

test("lets the site's browser send the payment header", async () => {
  const response = await app().request("/tab/usdc/naira", {
    method: "OPTIONS",
    headers: {
      origin: SITE,
      "access-control-request-method": "GET",
      "access-control-request-headers": "payment-signature",
    },
  });
  expect(response.headers.get("access-control-allow-origin")).toBe(SITE);
  expect(response.headers.get("access-control-allow-headers")?.toLowerCase()).toContain("payment-signature");
});

test("lets through the header the x402 client adds to every paid request", async () => {
  const response = await app().request("/tab/usdc/naira", {
    method: "OPTIONS",
    headers: {
      origin: SITE,
      "access-control-request-method": "GET",
      "access-control-request-headers": "access-control-expose-headers,payment-signature",
    },
  });
  const allowed = response.headers.get("access-control-allow-headers")?.toLowerCase() ?? "";
  expect(allowed).toContain("access-control-expose-headers");
});

test("lets the site's browser read the offer on a 402", async () => {
  const response = await app({ paid: demandsPayment }).request("/tab/usdc/naira", {
    headers: { origin: SITE },
  });
  expect(response.status).toBe(402);
  const exposed = response.headers.get("access-control-expose-headers")?.toLowerCase() ?? "";
  expect(exposed).toContain("payment-required");
  expect(exposed).toContain("payment-response");
});

test("gives another site's browser nothing to read", async () => {
  const response = await app().request("/info", { headers: { origin: "https://elsewhere.example" } });
  expect(response.headers.get("access-control-allow-origin")).toBeNull();
});

test("answers a paid request with what was bought", async () => {
  const response = await app().request("/tab/usdc/naira");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ item: "Naira rate, right now", rate: 1 });
});

test("answers 503, which is not charged, when it cannot give what was asked for", async () => {
  const empty = app({
    menu: [
      {
        slug: "naira",
        item: "Naira rate, right now",
        price: 50_000n,
        answer: async () => {
          throw new Error("No live cNGN rate right now");
        },
      },
    ],
  });
  const response = await empty.request("/tab/usdc/naira");
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "No live cNGN rate right now" });
});

test("has nothing at a path that is not on the menu", async () => {
  expect((await app().request("/tab/usdc/petrol")).status).toBe(404);
  expect((await app().request("/tab/usat/naira")).status).toBe(404);
});

test("returns what a settlement did", async () => {
  const response = await app().request("/settle", { method: "POST" });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "waiting", owed: "0", minimum: "1000000" });
});

test("refuses an address that asks for settlements too often", async () => {
  const one = app();
  const from = { method: "POST", headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" } };
  expect((await one.request("/settle", from)).status).toBe(200);
  expect((await one.request("/settle", from)).status).toBe(200);
  const refused = await one.request("/settle", from);
  expect(refused.status).toBe(429);
  expect(await refused.json()).toEqual({
    error: "Too many requests from this address. Try again in a minute.",
  });

  const other = { method: "POST", headers: { "x-forwarded-for": "198.51.100.4" } };
  expect((await one.request("/settle", other)).status).toBe(200);
});

test("says so plainly when a settlement fails, without the stack", async () => {
  const failing = app({
    settle: async () => {
      throw new Error("the RPC did not answer\n    at fetch");
    },
  });
  const response = await failing.request("/settle", { method: "POST" });
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "the RPC did not answer" });
});
