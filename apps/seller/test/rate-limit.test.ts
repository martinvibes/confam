import { expect, test } from "vitest";
import { rateLimiter } from "../src/rate-limit";

test("allows up to the limit inside a window, then refuses", () => {
  const allow = rateLimiter({ limit: 2, windowMs: 1_000, now: () => 0 });
  expect(allow("a")).toBe(true);
  expect(allow("a")).toBe(true);
  expect(allow("a")).toBe(false);
});

test("counts each caller on its own", () => {
  const allow = rateLimiter({ limit: 1, windowMs: 1_000, now: () => 0 });
  expect(allow("a")).toBe(true);
  expect(allow("b")).toBe(true);
  expect(allow("a")).toBe(false);
});

test("a new window starts the count again", () => {
  let now = 0;
  const allow = rateLimiter({ limit: 1, windowMs: 1_000, now: () => now });
  expect(allow("a")).toBe(true);
  expect(allow("a")).toBe(false);
  now = 1_000;
  expect(allow("a")).toBe(true);
});

test("forgets callers whose window has passed", () => {
  let now = 0;
  const allow = rateLimiter({ limit: 1, windowMs: 1_000, now: () => now });
  for (let caller = 0; caller < 500; caller++) allow(`caller-${caller}`);
  now = 5_000;
  allow("fresh");
  expect(allow.size()).toBe(1);
});
