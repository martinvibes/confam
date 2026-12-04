import { ArrowUpRight } from "lucide-react";
import { explorerAddress, explorerTransaction } from "@/lib/config";
import { DEPLOYMENT, MAINNET_RUN } from "@/lib/mainnet";

const short = (hash: string) => `${hash.slice(0, 8)}…${hash.slice(-4)}`;

/** The same tab as the one above, run with real money on Celo mainnet, step by step. */
export function MainnetRun() {
  return (
    <div className="proof">
      <div>
        <span className="chip chip-ok">
          <i className="dot" data-state="live" /> Live on Celo mainnet
        </span>
        <h3>The same tab, with real money.</h3>
        <p>
          On {MAINNET_RUN.date} an agent opened a tab in USDC, paid for five requests, and the seller received{" "}
          <b>{MAINNET_RUN.paidOut}</b> through Textile FX. Six transactions in all. Each one is public.
        </p>
        <p>
          The seller's settlement agent is{" "}
          <a className="link" href={explorerTransaction(DEPLOYMENT.agentRegistration)}>
            agent {DEPLOYMENT.agentId}
          </a>{" "}
          on Celo's <span className="whitespace-nowrap">ERC-8004</span> identity registry.{" "}
          <a className="link" href={explorerAddress(DEPLOYMENT.agentWallet)}>
            See its wallet
          </a>
          .
        </p>
      </div>

      <ol className="ledger panel-strong">
        {MAINNET_RUN.steps.map((step) => (
          <li key={step.what}>
            <b>{step.what}</b>
            <span>{step.detail}</span>
            {step.transaction ? (
              <a
                href={explorerTransaction(step.transaction)}
                aria-label={`${step.what}: view the transaction`}
              >
                {short(step.transaction)}
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            ) : (
              <em>No transaction</em>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
