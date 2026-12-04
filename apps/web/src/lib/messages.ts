import { formatUsdt } from "./money";
import { MINIMUM_COLLECTION, type NoticeCode, type TabState, uncollected } from "./tab-machine";

/**
 * What the console says when it will not do something. Each message names what happened and what
 * to do next, in the interface's voice.
 */
export function noticeText(code: NoticeCode, state: TabState): { title: string; body: string } {
  switch (code) {
    case "tab_full":
      return {
        title: "The tab is full.",
        body: "The next request would cost more than is left on it. Collect what is owed, or close the tab and open a bigger one.",
      };
    case "below_minimum":
      return {
        title: `Textile converts from ${formatUsdt(MINIMUM_COLLECTION, 0)} USDT up.`,
        body: `This tab owes ${formatUsdt(uncollected(state))} USDT so far. Let it run a little longer, then collect.`,
      };
    case "nothing_to_collect":
      return {
        title: "Nothing to collect yet.",
        body: "The seller is owed nothing new on this tab. Send some requests first.",
      };
    case "quote_failed":
      return {
        title: "No naira rate right now, so nothing was paid out.",
        body: "Textile could not be reached. The earnings stay on the tab, safe, until you collect again.",
      };
    case "collect_first":
      return {
        title: "Collect before closing.",
        body: `The seller is still owed ${formatUsdt(uncollected(state))} USDT. Collect it, then close the tab to refund the rest.`,
      };
  }
}
