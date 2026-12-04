/**
 * Confam on Celo mainnet: the deployed contracts and a real tab, with its transactions.
 * The same facts are in `deployments/` at the repository root; they are repeated here so the web app
 * builds on its own.
 */

export const DEPLOYMENT = {
  date: "4 December 2026",
  venueRegistry: "0x892fAa7FF8bC90F286aF1e9e12a43cCF693f02e7",
  payoutAccountFactory: "0xbd8dF91A2F3EbbeB068aD7b5120B3B599aab459A",
  walletDepositCollector: "0xADC24EF255A49E5Ed1E070742Fd5A593C0D66669",
  agentWallet: "0xe28280d584edc4236bC629a28F51BFF66f220e0F",
  /** The agent wallet's id on the ERC-8004 identity registry, and the transaction that registered it. */
  agentId: 10256,
  agentRegistration: "0xfa84e4d167cde088f6db0b934231a6cb41f735c6cbb9183ac6e4b85ef69c1a96",
} as const;

export interface RunStep {
  what: string;
  detail: string;
  /** The transaction that did it. Absent for the payments, which are signatures. */
  transaction?: string;
}

/** The second tab run on mainnet: paid in USDC, paid out in naira through Textile FX. */
export const MAINNET_RUN: { date: string; paidOut: string; steps: RunStep[] } = {
  date: "4 December 2026",
  paidOut: "₦1,525.52",
  steps: [
    {
      what: "Opened",
      detail: "The agent's wallet put 1.20 USDC on the tab",
      transaction: "0x2786d9ec8894198ca6ef5fd1e94d6a58f47b2f6b966032bef39b83f266f5f9b8",
    },
    { what: "Paid", detail: "Five requests at 0.21 USDC, about 10 ms each, by signature" },
    {
      what: "Claimed",
      detail: "The seller's agent claimed the 1.05 USDC the signatures proved",
      transaction: "0x9b4829bcb817a413a3a40dfbf83066acb824b7f9f2b17a223fcc6c76222d75c8",
    },
    {
      what: "Collected",
      detail: "Settled into the seller's inbox and moved to its payout account",
      transaction: "0x50642e56994a698bc6cecbcc41dbbcf2961df017fa0ea264543e26f2894a1042",
    },
    {
      what: "Swapped",
      detail: "1.05 USDC became 1.050731 USDT in a Uniswap pool",
      transaction: "0xbbb2552e1d3b75213eb1792b7d655b611598c8c95e8102d4598ec407458876af",
    },
    {
      what: "Paid out",
      detail: "1.050731 USDT became ₦1,525.52 on Textile FX, sent to the seller",
      transaction: "0xdf591cbfbe75d2669d59f7619a414930eff6f6bb405baa88507be4093fdc8a43",
    },
    {
      what: "Refunded",
      detail: "The tab closed and 0.15 USDC went back to the agent",
      transaction: "0x44e9aacfbfa93323e6dc34975d5700babdc01141933f6418cf22d6dce4c3c500",
    },
  ],
};
