import { CopyButton } from "@/components/CopyButton";
import { Hero } from "@/components/Hero";
import { Reveal } from "@/components/Reveal";
import { Rosette } from "@/components/Rosette";
import { Stamp } from "@/components/Stamp";
import { TabConsole } from "@/components/TabConsole";
import { CELO, explorerAddress, REPO_URL } from "@/lib/config";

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
    body: "The buyer's wallet deposits dollars into the official x402 channel contract on Celo.",
  },
  {
    title: "Proven",
    body: "Each request is a signed IOU for the running total. Nothing is sent to the chain.",
  },
  { title: "Released", body: "The seller claims the proven total. Anything unspent goes back to the buyer." },
  {
    title: "Paid in naira",
    body: "The seller's account converts on Textile, above their minimum rate, to their wallet.",
  },
];

export default function Home() {
  return (
    <>
      <Hero backdrop={<Rosette />} />

      <section className="section" id="tabs">
        <div className="wrap">
          <Reveal>
            <h2 className="section-title">Watch a tab run.</h2>
            <p className="section-lede">
              An agent opens a tab with a paid API, pays for each call with a signature, and the seller
              collects once, in naira. Open one and see.
            </p>
          </Reveal>

          <Reveal delay={120}>
            <TabConsole />
          </Reveal>

          <div className="facts">
            <div>
              <b>Open a tab from the wallet</b>
              <span>The deposit is the wallet's own transaction, so its spending limit applies.</span>
            </div>
            <div>
              <b>Pay with signed IOUs</b>
              <span>Each request carries a running total. It takes about 10 ms and costs no gas.</span>
            </div>
            <div>
              <b>Collect once, in naira</b>
              <span>The contract converts the total on Textile and pays the seller's wallet.</span>
            </div>
          </div>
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
              USAT, and the seller is paid in naira either way. Confam adds that payout, deposits a wallet can
              limit, and the service that runs it.
            </p>
            <ul className="status-list">
              <li>
                <span>Settlement contracts, independently reviewed</span>
                <span className="chip chip-ok">52 tests</span>
              </li>
              <li>
                <span>Buyer and seller kit, end to end on a fork of mainnet</span>
                <span className="chip chip-ok">Working</span>
              </li>
              <li>
                <span>Celo mainnet deployment</span>
                <span className="chip chip-wait">Next</span>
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
            <div className="code">
              <div className="code-top">
                <span>buyer.ts</span>
                <CopyButton text={BUYER_SNIPPET} what="code" />
              </div>
              <pre>
                <code>{BUYER_SNIPPET}</code>
              </pre>
            </div>
          </Reveal>
        </div>
      </section>
    </>
  );
}
