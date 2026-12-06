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
    case "wallet_refused":
      return {
        title: "Nothing was sent.",
        body: "You declined in your wallet, so no money moved. Open the tab again whenever you like.",
      };
    case "open_failed":
      return {
        title: "The tab did not open.",
        body: "Celo shows no deposit on the tab, so your money has not moved. Try again. If your wallet shows one still on its way, wait a minute and reload this page: the tab will be here.",
      };
    case "request_failed":
      return {
        title: "A request did not go through.",
        body: "Nothing was charged for it. What the agent already bought is still on the tab. Try again.",
      };
    case "settle_failed":
      return {
        title: "The seller's agent could not be reached.",
        body: `The ${owed} is still owed on the tab and your deposit is safe. Try again in a moment.`,
      };
    case "held":
      return {
        title: "Claimed, and waiting for a naira price.",
        body: "The agent took what the seller was owed, but Textile gave no quote just now. It sells the dollars on its next run. You can close the tab.",
      };
    case "close_failed":
      return {
        title: "The refund did not go through.",
        body: "Your money is still on the tab and still yours. Try closing again in a moment.",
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
