/**
 * Whether a deposit that was reported as failed went through after all.
 *
 * A wallet, or the connection it sends through, can answer with an error for a transaction that was
 * broadcast and then mined. Only the settlement contract knows, and it can take a few blocks to say
 * so, so the question is asked more than once before the answer is no.
 */
export interface LandedOptions {
  /** How many times to ask. */
  tries?: number;
  /** How long to wait between two asks. */
  pauseMs?: number;
  pause?: (ms: number) => Promise<void>;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** `left` reads what is on the tab from the chain. A read that fails counts as "not there yet". */
export async function depositLanded(
  left: () => Promise<bigint>,
  deposit: bigint,
  { tries = 6, pauseMs = 2_000, pause = wait }: LandedOptions = {},
): Promise<boolean> {
  for (let attempt = 0; attempt < tries; attempt++) {
    if (attempt > 0) await pause(pauseMs);
    const onTab = await left().catch(() => 0n);
    if (onTab >= deposit) return true;
  }
  return false;
}
