import { scrollToReveal } from "@/lib/reveal";

/** Below this width the wallets and the slip stack, and the one that is changing may be off screen. */
const STACKED = "(width < 62rem)";

/**
 * On a small screen, scrolls `element` into the space between the header and the action bar. On a wide
 * one the three parts sit side by side, so nothing moves. The page's own scroll behaviour decides
 * whether the move is smooth, which keeps it instant for people who ask for less motion.
 */
export function bringIntoView(element: Element | null | undefined, bar: Element | null): void {
  if (!element || !window.matchMedia(STACKED).matches) return;
  const header = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-h"));
  const covered = bar ? bar.getBoundingClientRect().height + 24 : 0;
  const { top, bottom } = element.getBoundingClientRect();
  const delta = scrollToReveal(
    { top, bottom },
    { top: Number.isFinite(header) ? header : 0, bottom: window.innerHeight - covered },
  );
  if (delta !== 0) window.scrollBy({ top: delta });
}
