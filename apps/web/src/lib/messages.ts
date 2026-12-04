import { payOut } from "./currencies";
import { formatUsdt } from "./money";
import { MINIMUM_PAYOUT, type NoticeCode, type TabState, unpaid } from "./tab-machine";

/**
 * What the tab says when it will not do something. Each message names what happened and what to do
 * next, in the interface's voice.
 */
export function noticeText(code: NoticeCode, state: TabState): { title: string; body: string } {
  const owed = `${formatUsdt(unpaid(state), 2)} ${state.payIn}`;
  const currency = payOut(state.payOut);
  switch (code) {
    case "tab_full":
      return {
        title: "The tab is used up.",
        body: "The next request would cost more than is left on it. Pay the seller, then close the tab.",
      };
    case "below_minimum":
      return {
        title: `Textile converts from ${formatUsdt(MINIMUM_PAYOUT, 2)} up.`,
        body: `The seller is owed ${owed} so far. Let the agent work a little more, then pay.`,
      };
    case "nothing_owed":
      return {
        title: "Nothing to pay yet.",
        body: "The seller is owed nothing new on this tab. Let the agent work first.",
      };
    case "no_rate":
      return {
        title: `No live ${currency.word} rate right now, so nothing was paid out.`,
        body: "Textile could not price it. The earnings stay on the tab, safe, until you pay again.",
      };
    case "pay_first":
      return {
        title: "Pay the seller before closing.",
        body:
          unpaid(state) < MINIMUM_PAYOUT
            ? `The seller is still owed ${owed}, and Textile converts from ${formatUsdt(MINIMUM_PAYOUT, 2)} up. Let the agent work a little more, pay, then close.`
            : `The seller is still owed ${owed}. Pay it, then close the tab to get the rest back.`,
      };
  }
}
