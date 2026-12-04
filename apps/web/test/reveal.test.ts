import { describe, expect, it } from "vitest";
import { scrollToReveal } from "@/lib/reveal";

/** A phone screen with a 72px header and an action bar covering everything below 664px. */
const free = { top: 72, bottom: 664 };

describe("scrollToReveal", () => {
  it("does not move when the element is already fully in the free band", () => {
    expect(scrollToReveal({ top: 100, bottom: 400 }, free)).toBe(0);
  });

  it("centres a short element that is below the band", () => {
    const delta = scrollToReveal({ top: 900, bottom: 1100 }, free);
    const top = 900 - delta;
    expect(top - free.top).toBe(free.bottom - (top + 200));
  });

  it("scrolls back up to an element that is above the band", () => {
    expect(scrollToReveal({ top: -500, bottom: -300 }, free)).toBeLessThan(0);
  });

  it("starts an element taller than the band at the top, just under the header", () => {
    expect(scrollToReveal({ top: 700, bottom: 1500 }, free, 12)).toBe(700 - 72 - 12);
  });

  it("moves an element that is only partly covered by the action bar", () => {
    expect(scrollToReveal({ top: 500, bottom: 700 }, free)).toBeGreaterThan(0);
  });
});
