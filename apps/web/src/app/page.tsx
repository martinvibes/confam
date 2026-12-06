import { CopyButton } from "@/components/CopyButton";
import { Hero } from "@/components/Hero";
import { MainnetRun } from "@/components/MainnetRun";
import { Reveal } from "@/components/Reveal";
import { Rosette } from "@/components/Rosette";
import { Stamp } from "@/components/Stamp";
import { TabStory } from "@/components/tab/TabStory";
import { CELO, explorerAddress, explorerTransaction, REPO_URL } from "@/lib/config";
import { DEPLOYMENT } from "@/lib/mainnet";

const INSTALL_SNIPPET = `pnpm add "github:martinvibes/confam#path:/packages/sdk" viem`;

const BUYER_SNIPPET = `import { createBuyer, viemDepositSender } from "@confam/sdk";

const buyer = createBuyer({
  payer,                // the wallet that owns the tab
  voucherSigner,        // signs IOUs, holds no funds
  publicClient,
  sender: viemDepositSender({ walletClient, publicClient }),
  collector,
  tabSize: 2_000_000n,  // 2 USDT
});

// The first call opens the tab. Every call after is a signature.
const response = await buyer.fetch("https://seller.example/rate");`;

const MOVES = [
  {
    title: "Held",
    body: "The buyer's wallet deposits USDT, USDC or USAT into the official x402 channel contract on Celo.",
  },
  {
    title: "Proven",
    body: "Each request is a signed IOU for the running total. Nothing is sent to the chain.",
  },
  { title: "Released", body: "The seller claims the proven total. Anything unspent goes back to the buyer." },
  {
    title: "Paid in naira",
    body: "The seller's account converts on Textile, above their minimum rate. Rupiah, pesos and reais work the same way.",
  },
];

export default function Home() {
  return (
    <>
      <Hero backdrop={<Rosette />} />

      <section className="section" id="tabs">
        <div className="wrap">
          <Reveal>
            <h2 className="section-title">Run a tab.</h2>
            <p className="section-lede">
              An agent buys from a seller a few cents at a time, in dollars. The seller is paid once, in their
              own currency. Choose the two sides, then press the button.
            </p>
          </Reveal>

          <Reveal delay={120}>
            <TabStory />
          </Reveal>

          <Reveal>
            <MainnetRun />
          </Reveal>
        </div>
      </section>

      <section className="gold-band section" id="how">
        <div className="wrap">
          <h2 className="section-title">How a dollar becomes naira</h2>
          <div className="moves">
            {MOVES.map((move, index) => (
              <Reveal key={move.title} delay={index * 90}>
                <div className="move">
                  <div className="n">{index + 1}</div>
                  <b>{move.title}</b>
                  <p>{move.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <Reveal>
            <h2 className="section-title">A thousand requests should not be a thousand payments.</h2>
          </Reveal>
          <div className="versus">
            <Reveal>
              <div className="old panel">
                <div className="big">1,000</div>
                <p>
                  <b>Settling every request.</b> One onchain payment each. At a fraction of a cent per
                  request, the fee is more than the sale.
                </p>
              </div>
            </Reveal>
            <Reveal delay={120}>
              <div className="new panel-strong">
                <div className="big">2</div>
                <p>
                  <b>On a Confam tab.</b> One transaction to open, one to collect. Everything between is a
                  signature.
                </p>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      <section
        className="section"
        id="jobs"
        style={{ background: "var(--bg-2)", borderBlock: "1px solid var(--line)" }}
      >
        <div className="wrap jobs">
          <Reveal>
            <span className="chip chip-wait">In development</span>
            <h2 className="section-title pressed" style={{ marginTop: 18 }}>
              The same rule for work you can touch.
            </h2>
            <p className="section-lede">
              Someone abroad funds a job back home. The contractor will be paid per milestone, in naira, only
              after a different verified person confirms the work on site. The contract itself checks that the
              inspector and the contractor are not the same person.
            </p>
          </Reveal>
          <Reveal delay={120}>
            <div className="bill panel-strong">
              <Stamp />
              <div className="bill-head">
                <span className="label">Roofing, Plot 14 Adeola Close, Ibadan</span>
                <span className="chip">Example</span>
              </div>
              <div className="bill-row">
                <div>
                  <b>Strip old sheets, repair rafters</b>
                  <small>Confirmed on site by the inspector</small>
                </div>
                <div className="amt">₦640,000.00</div>
                <span className="chip chip-ok">Paid</span>
              </div>
              <div className="bill-row">
                <div>
                  <b>Lay long-span aluminium sheets</b>
                  <small>Waiting for the inspector's visit</small>
                </div>
                <div className="amt">₦1,111,900.00</div>
                <span className="chip chip-wait">Claimed</span>
              </div>
              <div className="bill-row">
                <div>
                  <b>Ridge caps, gutters, fascia</b>
                  <small>Not started</small>
                </div>
                <div className="amt">₦420,000.00</div>
                <span className="chip">Held</span>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      <section className="section" id="developers">
        <div className="wrap dev">
          <Reveal>
            <h2 className="section-title">Built on the official x402 scheme.</h2>
            <p className="section-lede">
              Buyer funds sit in x402's own{" "}
              <a className="link" href={explorerAddress(CELO.settlement)}>
                batch-settlement contract
              </a>{" "}
              on Celo, so any standard x402 client can pay a Confam seller. Buyers can pay in USDT, USDC or
              USAT, and the seller is paid in naira, rupiah, pesos or reais. Confam adds that payout, deposits
              a wallet can limit, and the agent that runs it.
            </p>
            <ul className="status-list">
              <li>
                <a className="link" href={explorerAddress(DEPLOYMENT.payoutAccountFactory)}>
                  Contracts on Celo mainnet
                </a>
                <span className="chip chip-ok">Live</span>
              </li>
              <li>
                <span>Paid in USDC and USDT, paid out in naira through Textile</span>
                <span className="chip chip-ok">Done for real</span>
              </li>
              <li>
                <a className="link" href="#tabs">
                  A hosted seller you can pay from this page
                </a>
                <span className="chip chip-ok">Live</span>
              </li>
              <li>
                <a className="link" href={explorerTransaction(DEPLOYMENT.agentRegistration)}>
                  Settlement agent on the ERC-8004 registry
                </a>
                <span className="chip chip-ok">Agent {DEPLOYMENT.agentId}</span>
              </li>
              <li>
                <span>Contracts and kit, independently reviewed twice</span>
                <span className="chip chip-ok">146 tests</span>
              </li>
              <li>
                <span>Job escrow</span>
                <span className="chip">In development</span>
              </li>
            </ul>
            <p style={{ marginTop: 28 }}>
              <a className="btn btn-ghost" href={REPO_URL}>
                Read the code on GitHub
              </a>
            </p>
          </Reveal>

          <Reveal delay={120}>
            <div className="code-stack">
              <div className="code">
                <div className="code-top">
                  <span>Install the kit</span>
                  <CopyButton text={INSTALL_SNIPPET} what="command" />
                </div>
                <pre>
                  <code>{INSTALL_SNIPPET}</code>
                </pre>
              </div>
              <div className="code">
                <div className="code-top">
                  <span>buyer.ts</span>
                  <CopyButton text={BUYER_SNIPPET} what="code" />
                </div>
                <pre>
                  <code>{BUYER_SNIPPET}</code>
                </pre>
              </div>
            </div>
          </Reveal>
        </div>
      </section>
    </>
  );
}
