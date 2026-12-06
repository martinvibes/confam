import { describe, expect, it } from "vitest";
import { depositLanded } from "../src/lib/real/landed";

const DEPOSIT = 1_200_000n;

/** A chain that answers each read with the next value, and repeats the last one after that. */
function chain(...answers: (bigint | Error)[]) {
  let reads = 0;
  const pauses: number[] = [];
  return {
    left: async () => {
      const answer = answers[Math.min(reads++, answers.length - 1)];
      if (answer instanceof Error) throw answer;
      return answer as bigint;
    },
    pause: async (ms: number) => {
      pauses.push(ms);
    },
    reads: () => reads,
    pauses,
  };
}

describe("a deposit the wallet reported as failed", () => {
  it("is found when the money is already on the tab", async () => {
    const { left, pause, reads, pauses } = chain(DEPOSIT);
    expect(await depositLanded(left, DEPOSIT, { pause })).toBe(true);
    expect(reads()).toBe(1);
    expect(pauses).toEqual([]);
  });

  it("is waited for while it is still on its way", async () => {
    const { left, pause, reads, pauses } = chain(0n, 0n, DEPOSIT);
    expect(await depositLanded(left, DEPOSIT, { pause, pauseMs: 500 })).toBe(true);
    expect(reads()).toBe(3);
    expect(pauses).toEqual([500, 500]);
  });

  it("is given up on when nothing arrives", async () => {
    const { left, pause, reads } = chain(0n);
    expect(await depositLanded(left, DEPOSIT, { pause, tries: 4 })).toBe(false);
    expect(reads()).toBe(4);
  });

  it("does not count less than the deposit as the deposit", async () => {
    const { left, pause } = chain(DEPOSIT - 1n);
    expect(await depositLanded(left, DEPOSIT, { pause, tries: 2 })).toBe(false);
  });

  it("treats a read that fails as not there yet", async () => {
    const { left, pause, reads } = chain(new Error("the node did not answer"), DEPOSIT);
    expect(await depositLanded(left, DEPOSIT, { pause })).toBe(true);
    expect(reads()).toBe(2);
  });
});
