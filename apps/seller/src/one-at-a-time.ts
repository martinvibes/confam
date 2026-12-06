/**
 * Runs `job` one at a time.
 *
 * A caller that arrives while a run is in progress is given the run after it, never the one already
 * going, because that one may have read its inputs before the caller's own work existed. Everyone
 * who arrives during the same run shares that next run.
 */
export function oneAtATime<T>(job: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | undefined;
  let next: Promise<T> | undefined;

  const start = (): Promise<T> => {
    const run = job().finally(() => {
      if (running === run) running = undefined;
    });
    running = run;
    return run;
  };

  return () => {
    if (!running) return start();
    next ??= running
      .then(
        () => undefined,
        () => undefined,
      )
      .then(() => {
        next = undefined;
        return start();
      });
    return next;
  };
}
