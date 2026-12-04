# Confam

**Money held in dollars, released when the work is proven, paid out in naira.**

Confam is a settlement layer on [Celo](https://celo.org) for AI agents and the people they work for. It builds on x402's official `batch-settlement` payment scheme and adds what that scheme leaves open: payout in a local stablecoin, deposits a wallet's own spending rules can enforce, and an escrow for work that happens in the physical world.

> Status: built for the Celo **Agents Open for Business** hackathon. Contracts, kit and web app are in place and tested against Celo mainnet state; the mainnet deployment is next. See [What is built](#what-is-built).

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
                                  collect ─────────────────────▶ Inbox, then PayoutAccount
                                  payout (Textile quote) ──────▶ seller wallet (cNGN)
```

## Built on the official scheme

x402 defines `batch-settlement` for EVM chains and ships a reference contract, `x402BatchSettlement`. It is deployed and verified on Celo mainnet at `0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003`. On 3 December 2026 it had never been used on Celo, and Celo's hosted x402 facilitator does not offer the scheme.

Confam does not fork it. Buyer funds sit in the reference contract, and any standard x402 client can pay a Confam seller. Confam adds:

| Contract | Role |
|---|---|
| [`WalletDepositCollector`](contracts/src/WalletDepositCollector.sol) | Funds a channel from the funder's own transaction, so a smart wallet's cap and allowlist apply and the transaction can carry an attribution tag. |
| [`PayoutAccount`](contracts/src/PayoutAccount.sol) | A seller's channel receiver. Converts what buyers paid into the seller's currency and forwards it. Tokens can only leave to the seller's recipient, or through a conversion the seller approved, at or above the seller's rate floor for it. |
| [`Inbox`](contracts/src/Inbox.sol) | Where a seller's earnings arrive. It is the channel receiver and the `payTo` of offers, and only the seller's payout account can empty it. Keeping it apart from the account that swaps means money arriving can never be mistaken for a swap's proceeds. |
| [`VenueSwap`](contracts/src/libraries/VenueSwap.sol) | Runs a swap from untrusted calldata: allowlisted venue, exact approval, balance-change checks. |
| `ConfamJobs` | Milestone escrow released on a human inspector's onchain attestation. |

The design, including what has and has not been verified on mainnet, is in [docs/design.md](docs/design.md).

## Repository layout

```
contracts/        Solidity (Foundry). Sources, tests, deploy script.
packages/sdk/     TypeScript kit: buyer, seller, settlement agent, facilitator, venues.
apps/web/         Web app (Next.js): landing page and a live tab you can run.
docs/             Design and implementation plans.
```

## Using the kit

A buyer agent pays any x402 `batch-settlement` seller. The first request opens a tab from the wallet; every request after that is a signed voucher and no transaction.

```ts
import { createBuyer, viemDepositSender } from "@confam/sdk";

const buyer = createBuyer({
  payer,                 // the wallet that owns the tab
  voucherSigner,         // a separate key that signs vouchers and holds no funds
  publicClient,
  sender: viemDepositSender({ walletClient, publicClient, dataSuffix }),
  collector,             // WalletDepositCollector
  tabSize: 2_000_000n,   // 2 USD₮
});

const response = await buyer.fetch("https://seller.example/rate");
await buyer.closeTab("https://seller.example/rate"); // refund what was not spent
```

A seller prices a route in USD₮ and is paid in cNGN. The settlement agent does the back-office work.

```ts
import { celoPaymentTokens, createSeller, SettlementAgent, TextileClient, textileVenue, uniswapV3Venue } from "@confam/sdk";

const { USDT, USDC } = celoPaymentTokens;
const seller = await createSeller({ inbox, operator, facilitator, publicClient, tokens: [USDT, USDC] });
// register routes with seller.resourceServer; list seller.accept(1_000n, USDT) and seller.accept(1_000n, USDC)
// in a route's accepts to let the buyer choose what to pay in

const agent = new SettlementAgent({
  channelManagers: seller.channelManagers,
  payoutAccount, publicClient, operatorWallet,
  // Textile for the local currency, a Uniswap pool to turn USDC into USD₮ first
  venues: [textileVenue({ client: new TextileClient({ apiKey }) }), uniswapV3Venue(pool)],
  dataSuffix,
});
const report = await agent.tick(); // claim, settle, swap USDC to USD₮ if needed, pay out above the seller's floor
```

## Quick start

Requires Node 22, pnpm 10 and [Foundry](https://getfoundry.sh) 1.2.2 (`foundryup -i v1.2.2`; CI pins the same version so formatting checks agree).

```sh
pnpm install
pnpm build          # compile contracts, type-check the kit
pnpm test           # contracts, kit and web app tests, offline, no secrets
```

Run the web app locally:

```sh
pnpm --filter @confam/web dev   # http://localhost:3210
```

It needs no keys. The naira rate comes from Textile's public preview endpoint, and the vouchers the demo tab signs use the same EIP-712 domain and type the settlement contract verifies. Its onchain steps are simulated and labelled as such until the mainnet deployment.

Tests against live Celo mainnet state are opt-in:

```sh
# contracts: the deployed x402 contract, real tokens, replayed Textile fills
CELO_RPC_URL=https://forno.celo.org pnpm --filter @confam/contracts run test:fork

# the whole product, through the kit, on a local fork
anvil --fork-url https://forno.celo.org --port 8599
CONFAM_FORK_RPC=http://127.0.0.1:8599 pnpm --filter @confam/sdk run test:fork
```

## What is built

- [x] Design and plan
- [x] Settlement contracts: `WalletDepositCollector`, `PayoutAccount`, `PayoutAccountFactory`, `VenueRegistry`, `VenueSwap`
- [x] 68 offline contract tests, including the full tab lifecycle against the unmodified x402 reference contract
- [x] 6 Celo mainnet fork tests against the deployed reference contract, real USD₮ and real cNGN
- [x] Kit: buyer, seller, settlement agent, Textile and Uniswap venues, 41 offline tests
- [x] Pay in USD₮, USDC or USA₮; be paid in cNGN, IDRX, wARS or wBRL, with a rate floor per conversion
- [x] A `batch-settlement` facilitator for Celo, usable in process or over HTTP
- [x] End-to-end test of the whole product on a fork of Celo mainnet
- [x] Web app: live naira rate from Textile, an interactive tab with real voucher signatures, 16 tests
- [ ] `ConfamJobs` escrow
- [ ] Mainnet deployment and tagged transactions

## Tokens

| | Tokens | Notes |
|---|---|---|
| Buyers pay in | USD₮, USDC, USA₮ | USD₮ is the bridge: the token Textile trades against local currencies. Others are swapped into it first. |
| Sellers are paid in | cNGN, IDRX, wARS, wBRL | Whatever Textile has depth for against USD₮. On 4 December 2026 that was about $32,000 for cNGN, $230,000 for IDRX, $11,000 for wARS and $13 for wBRL. |

A seller sets one rate floor per conversion they allow, and nothing else can run. USD₮ to cNGN and USDC to USD₮ to cNGN are exercised end to end on a fork of mainnet; the other currencies are supported by configuration and have not been run end to end.

## Evidence

**A contract can be the Textile taker.** A Textile maker signs an order that only one named taker can fill, so this cannot be faked on a fork. [`TextileReplay.t.sol`](contracts/test/fork/TextileReplay.t.sol) takes two USD₮ → cNGN fills that wallets really made on Celo mainnet, forks the chain one block earlier, places `PayoutAccount` code at the taker's address and sends the original calldata to Textile's live reactor through `payout`. The account approves, fills, checks its own balance changes and forwards the cNGN, with the same amounts as the original trades:

| Mainnet fill | USD₮ paid, fee included | cNGN forwarded to the seller |
|---|---|---|
| [`0x3d87452f…0581`](https://celoscan.io/tx/0x3d87452f4788b0c749082464f93fa1069910747ada779db49f6f58e93eb10581) | 1.107637 | 1,600.000000 |
| [`0x5f79064d…373b`](https://celoscan.io/tx/0x5f79064dd5258a9a7334a5d1f3ba2195e8042aba73379227df80ab508fd3373b) | 199.570000 | 288,252.060438 |

**The official channel contract works with a wallet-sent deposit.** [`CeloFork.t.sol`](contracts/test/fork/CeloFork.t.sol) deposits real USD₮ into the deployed `x402BatchSettlement` through `WalletDepositCollector`, claims a signed voucher, collects it through the seller's inbox into a `PayoutAccount` and pays out real cNGN.

**The whole product runs end to end.** [`e2e.fork.test.ts`](packages/sdk/test/e2e.fork.test.ts) runs on a fork of Celo mainnet with the official x402 client, server and facilitator code: the buyer's wallet makes one tagged deposit, six requests are paid with vouchers and no transactions, the settlement agent claims and settles 1.5 USD₮ into the seller's payout account and converts it to cNGN through a real pool, and the buyer closes the tab and is refunded the unspent 0.5 USD₮.

**A buyer can pay in USDC and the seller still gets naira.** Textile quotes cNGN against USD₮ only, so the same test runs a second tab priced in USDC. The settlement agent claims both tabs, swaps the USDC to USD₮ inside the seller's payout account through Uniswap's USDC/USD₮ pool, and pays everything out as cNGN. Each tab is refunded in the token it was opened with. Neither side sees the swap.

**Hostile inputs are rejected.** The tests include a caller aiming swap calldata at the token itself, a venue returning less than the floor, and an attacker asking the settlement contract to pull a victim's approved tokens into a channel the attacker controls.

**Independently reviewed, twice.** A separate reviewer read the contracts against the live Textile source before deployment, and again after multi-token support was added. The first review found that a rate floor of zero let a stolen server key sell a seller's balance for nothing; a conversion with no floor now cannot run at all. The second led to the `Inbox`: a swap is judged by the swapping contract's balance changes, and anyone can make a seller's claimed earnings arrive at any moment, so earnings landing in the same contract could be passed off as a swap's proceeds. [`Inbox.t.sol`](contracts/test/Inbox.t.sol) runs that attack against the unmodified x402 contract: it succeeds on a contract that receives and swaps at one address, and fails on a Confam payout account.

Not yet verified on mainnet: Textile's API issuing a firm quote that names our own account as taker. The list is kept in [docs/design.md](docs/design.md#unverified).

## Built during the hackathon

All code in this repository was written from 3 December 2026, inside the hackathon window that opened on 20 November 2026. The vendored file `contracts/test/vendor/x402/x402BatchSettlement.sol` is the unmodified x402 reference contract (MIT, Coinbase), used only so tests run offline.

## Licence

MIT. See [LICENSE](LICENSE).
