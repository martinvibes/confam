import { describe, expect, it } from "vitest";
import { cached } from "../src/cached";

describe("cached", () => {
  const counter = () => {
    let reads = 0;
    return async () => ++reads;
  };

  it("reads once while the value is fresh", async () => {
    let clock = 0;
    const get = cached(
      counter(),
      () => 1_000,
      () => clock,
    );
    expect(await get()).toBe(1);
    clock = 999;
    expect(await get()).toBe(1);
  });

  it("reads again once the value has aged out", async () => {
    let clock = 0;
    const get = cached(
      counter(),
      () => 1_000,
      () => clock,
    );
    await get();
    clock = 1_000;
    expect(await get()).toBe(2);
  });

  it("shares one read between callers that arrive together", async () => {
    const get = cached(
      counter(),
      () => 1_000,
      () => 0,
    );
    expect(await Promise.all([get(), get(), get()])).toEqual([1, 1, 1]);
  });

  it("lets the value decide how long it is kept", async () => {
    let clock = 0;
    const get = cached(
      counter(),
      (value) => (value === 1 ? 10 : 1_000),
      () => clock,
    );
    await get();
    clock = 10;
    expect(await get()).toBe(2);
    clock = 500;
    expect(await get()).toBe(2);
  });

  it("does not keep a failed read", async () => {
    let calls = 0;
    const get = cached(
      async () => {
        if (++calls === 1) throw new Error("down");
        return "up";
      },
      () => 1_000,
      () => 0,
    );
    await expect(get()).rejects.toThrow("down");
    expect(await get()).toBe("up");
  });
});
