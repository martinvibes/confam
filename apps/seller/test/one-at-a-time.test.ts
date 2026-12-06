import { expect, test } from "vitest";
import { oneAtATime } from "../src/one-at-a-time";

/** A job whose runs are finished by hand, so a test decides what overlaps. */
function manualJob() {
  const finish: ((value: number) => void)[] = [];
  const fail: ((error: Error) => void)[] = [];
  let started = 0;
  const job = () =>
    new Promise<number>((resolve, reject) => {
      started += 1;
      finish.push(resolve);
      fail.push(reject);
    });
  return { job, finish, fail, started: () => started };
}
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a call made while nothing is running starts a run", async () => {
  const { job, finish, started } = manualJob();
  const run = oneAtATime(job);
  const result = run();
  expect(started()).toBe(1);
  finish[0]?.(7);
  await expect(result).resolves.toBe(7);
});

test("callers that arrive during a run share one run that starts after it", async () => {
  const { job, finish, started } = manualJob();
  const run = oneAtATime(job);
  const first = run();
  const second = run();
  const third = run();
  expect(started()).toBe(1);

  finish[0]?.(1);
  await expect(first).resolves.toBe(1);
  await turn();
  expect(started()).toBe(2);

  finish[1]?.(2);
  await expect(second).resolves.toBe(2);
  await expect(third).resolves.toBe(2);
  expect(started()).toBe(2);
});

test("a failed run does not stop the one waiting behind it", async () => {
  const { job, finish, fail, started } = manualJob();
  const run = oneAtATime(job);
  const first = run();
  const second = run();
  fail[0]?.(new Error("rpc down"));
  await expect(first).rejects.toThrow("rpc down");
  await turn();
  expect(started()).toBe(2);
  finish[1]?.(5);
  await expect(second).resolves.toBe(5);
});

test("once idle again, the next call starts its own run", async () => {
  const { job, finish, started } = manualJob();
  const run = oneAtATime(job);
  const first = run();
  finish[0]?.(1);
  await first;
  const later = run();
  expect(started()).toBe(2);
  finish[1]?.(9);
  await expect(later).resolves.toBe(9);
});
