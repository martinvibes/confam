/**
 * Wraps a slow read so that many callers share one answer. The answer is kept for as long as `ttlFor`
 * says, callers that arrive during a read wait for that same read, and a failed read is not kept.
 */
export function cached<T>(
  read: () => Promise<T>,
  ttlFor: (value: T) => number,
  now: () => number = Date.now,
): () => Promise<T> {
  let kept: { value: T; until: number } | undefined;
  let reading: Promise<T> | undefined;

  return () => {
    if (kept && now() < kept.until) return Promise.resolve(kept.value);
    reading ??= read()
      .then((value) => {
        kept = { value, until: now() + ttlFor(value) };
        return value;
      })
      .finally(() => {
        reading = undefined;
      });
    return reading;
  };
}
