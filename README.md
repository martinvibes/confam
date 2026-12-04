# Confam

**Money held in dollars, released when the work is proven, paid out in naira.**

Confam is a settlement layer on [Celo](https://celo.org) for AI agents and the people they work for. It builds on x402's official `batch-settlement` payment scheme and adds what that scheme leaves open: payout in a local stablecoin, deposits a wallet's own spending rules can enforce, and an escrow for work that happens in the physical world.

> Status: under active construction for the Celo **Agents Open for Business** hackathon. Contracts and tests land first; the SDK, facilitator and app follow. See [What is built](#what-is-built).

## The problem

An agent can pay for a web request with [x402](https://x402.org). On Celo today that default flow has four gaps:

| Gap | Why it happens |
|---|---|
| A wallet's spend cap does not bound x402 payments | The payment is a signature that a relay cashes. The wallet contract never sees it. |
| A sub-cent request costs more to settle than it earns | Every request is its own onchain settlement. |
| A seller cannot be paid in naira unless the buyer already holds naira | Nothing converts along the way, and FX venues have a minimum size. |
| Payments are not attributed to the app that caused them | The relay, not the app, sends the transaction. |

## How Confam closes them

**Tabs, for machine work.** An agent prepays into a payment channel and pays per request with signed vouchers. No transaction is sent per request. The seller's earnings are claimed onchain in batches and paid out in cNGN.

**Jobs, for physical work.** A sender funds a job back home. Each milestone is paid to the contractor only after a different, verified human inspector attests to it onchain.

Both modes share one path: a contract holds USD₮ and, at the moment it pays out, swaps on [Textile FX](https://textilecredit.com) and forwards the local stablecoin to the recipient.

```
 buyer agent                     seller API                      onchain (Celo)
 ───────────                     ──────────                      ──────────────
 wallet ── deposit ────────────────────────────────────────────▶ x402BatchSettlement
 request ───────────────────────▶ 402 + offer
 request + signed voucher ──────▶ verify, serve, keep voucher
 request + signed voucher ──────▶ verify, serve, keep voucher
                                  claim latest vouchers ───────▶ x402BatchSettlement
                                  settle ──────────────────────▶ PayoutAccount (USD₮)
                                  payout (Textile quote) ──────▶ seller wallet (cNGN)
```

## Built on the official scheme

x402 defines `batch-settlement` for EVM chains and ships a reference contract, `x402BatchSettlement`. It is deployed and verified on Celo mainnet at `0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003`. On 3 December 2026 it had never been used on Celo, and Celo's hosted x402 facilitator does not offer the scheme.

Confam does not fork it. Buyer funds sit in the reference contract, and any standard x402 client can pay a Confam seller. Confam adds:

| Contract | Role |
|---|---|
| [`WalletDepositCollector`](contracts/src/WalletDepositCollector.sol) | Funds a channel from the funder's own transaction, so a smart wallet's cap and allowlist apply and the transaction can carry an attribution tag. |
| [`PayoutAccount`](contracts/src/PayoutAccount.sol) | A seller's channel receiver. Converts settled USD₮ to a local stablecoin and forwards it. Tokens can only leave to the seller's recipient or through a swap that meets the seller's rate floor. |
| [`VenueSwap`](contracts/src/libraries/VenueSwap.sol) | Runs a swap from untrusted calldata: allowlisted venue, exact approval, balance-change checks. |
| `ConfamJobs` | Milestone escrow released on a human inspector's onchain attestation. |

The design, including what has and has not been verified on mainnet, is in [docs/design.md](docs/design.md).

## Repository layout

```
contracts/        Solidity (Foundry). Sources, tests, deploy script.
packages/sdk/     TypeScript kit for buyers and sellers.            (in progress)
apps/facilitator/ batch-settlement facilitator configured for Celo. (in progress)
apps/web/         Web app.                                          (in progress)
docs/             Design and implementation plans.
```

## Quick start

Requires Node 22, pnpm 10 and [Foundry](https://getfoundry.sh).

```sh
pnpm install
pnpm contracts:build
pnpm contracts:test
```

Tests run offline with no secrets. Tests that fork Celo mainnet are skipped unless `CELO_RPC_URL` is set:

```sh
CELO_RPC_URL=https://forno.celo.org pnpm --filter @confam/contracts run test:fork
```

## What is built

- [x] Design and plan
- [ ] Settlement contracts and tests
- [ ] Celo fork tests against the deployed reference contract
- [ ] SDK: buyer kit, seller kit, settlement agent
- [ ] Facilitator for Celo
- [ ] `ConfamJobs` escrow
- [ ] Web app
- [ ] Mainnet deployment and tagged transactions

## Built during the hackathon

All code in this repository was written from 3 December 2026, inside the hackathon window that opened on 20 November 2026. The vendored file `contracts/test/vendor/x402/x402BatchSettlement.sol` is the unmodified x402 reference contract (MIT, Coinbase), used only so tests run offline.

## Licence

MIT. See [LICENSE](LICENSE).
