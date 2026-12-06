export interface RateLimitOptions {
  /** Calls allowed per caller in one window. */
  limit: number;
  windowMs: number;
  now?: () => number;
}

export interface RateLimiter {
  /** Counts one call for `caller` and says whether it is within the limit. */
  (caller: string): boolean;
  /** How many callers are being counted right now. */
  size(): number;
}

/** How many callers to count before clearing out the ones whose window has passed. */
const SWEEP_ABOVE = 256;

/** A fixed-window limit per caller, kept in memory. Enough to keep one address from running up gas. */
export function rateLimiter({ limit, windowMs, now = Date.now }: RateLimitOptions): RateLimiter {
  const windows = new Map<string, { started: number; calls: number }>();

  const allow = (caller: string): boolean => {
    const at = now();
    if (windows.size > SWEEP_ABOVE) {
      for (const [key, window] of windows) if (at - window.started >= windowMs) windows.delete(key);
    }
    const window = windows.get(caller);
    if (!window || at - window.started >= windowMs) {
      windows.set(caller, { started: at, calls: 1 });
      return limit >= 1;
    }
    window.calls += 1;
    return window.calls <= limit;
  };
  allow.size = () => windows.size;
  return allow;
}
