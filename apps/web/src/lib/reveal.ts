/** Two edges measured from the top of the screen, in pixels. */
export interface Span {
  top: number;
  bottom: number;
}

/**
 * How far to scroll so `element` sits inside `free`, the part of the screen nothing covers. Zero when it
 * is already fully there. A short element is centred; one taller than the band starts at its top.
 */
export function scrollToReveal(element: Span, free: Span, margin = 12): number {
  if (element.top >= free.top && element.bottom <= free.bottom) return 0;
  const height = element.bottom - element.top;
  const room = free.bottom - free.top;
  const lead = height + margin * 2 >= room ? margin : (room - height) / 2;
  return Math.round(element.top - free.top - lead);
}
