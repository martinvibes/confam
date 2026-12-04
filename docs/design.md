# Confam design

Status: living document. Sections marked **unverified** describe behaviour read from docs or source that has not yet been exercised on Celo mainnet.

## What Confam is

Money held in dollars, released when the work is proven, paid out in naira.

Confam is a settlement layer on Celo for two kinds of work:

- **Tabs** — machine work. An agent prepays into a payment channel, pays a seller per request with signed vouchers, and the seller's earnings are collected onchain in batches and paid out in a local stablecoin such as cNGN.
- **Jobs** — physical work. A sender funds a job, and each milestone is paid to the contractor only after a different, verified human inspector attests to it onchain.

Both modes share one conversion path: a contract holds USD₮ and, at the moment it pays out, swaps on Textile FX as the taker and forwards the local stablecoin to the recipient.

## Why it exists

x402 lets an agent pay for a web request, but on Celo the default flow has four gaps, each documented by the teams involved:

| Gap | Cause | Confam's answer |
|---|---|---|
| A spend cap on an Altana session key does not bound x402 payments | The payment is a signature a relay cashes; the wallet contract never sees it | Deposits are sent by the wallet itself, so the cap and allowlist are enforced onchain |
| Sub-cent requests cost more to settle than they earn | One onchain settlement per request | Vouchers are free; one claim covers any number of requests |
| No currency conversion in the payment path, and Textile's minimum is about $1 | The relay only submits a transfer | Earnings accumulate past the minimum and convert in one fill |
| Hosted x402 settlements carry no attribution tag | The relay is the transaction sender | Deposit, claim and payout are our own tagged transactions |

## Build on the official scheme, do not fork it

x402 defines a `batch-settlement` scheme for EVM chains: a unidirectional payment channel with cumulative vouchers. Its reference contract, `x402BatchSettlement`, is deployed on Celo mainnet at the canonical address and verified. On 3 December 2026 it had zero transactions on Celo, and Celo's hosted facilitator advertises only `exact` and `upto`.

Confam therefore does not implement its own channel. User funds sit in the audited reference contract, and any standard x402 client can pay a Confam seller. Confam adds the parts the scheme leaves to integrators.

| Layer | Provided by | Notes |
|---|---|---|
| Channel escrow, vouchers, claim, settle, refund, timed withdrawal | `x402BatchSettlement` (reference contract) | `0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003` |
| Client, server and facilitator scheme logic | `@x402/evm/batch-settlement/*` | Official SDK, 2.33.0 |
| Deposit from the payer's own transaction | **`WalletDepositCollector`** | An `IDepositCollector`; makes wallet policy and tags apply |
| Where a seller's earnings arrive | **`Inbox`** | The channel's `receiver` and the `payTo` of offers |
| Local-currency payout for a seller | **`PayoutAccount`** and **`PayoutAccountFactory`** | Collects from the inbox; converts and forwards |
| Venue allowlist and guarded swap | **`VenueRegistry`**, **`VenueSwap`** | Shared by payouts and jobs |
| Milestone escrow with human attestation | **`ConfamJobs`** | Self Agent ID plus the ERC-8004 validation registry |
| A batch-settlement facilitator for Celo | **`apps/facilitator`** | Official scheme classes, Celo configuration |
| Seller and buyer kits, settlement agent | **`packages/sdk`** | Thin wrappers over the official SDK |

## Contracts

All contracts target Solidity 0.8.28 and the Cancun EVM (transient storage is required by the reference contract and is available on Celo).

### WalletDepositCollector

The reference contract funds a channel through a pluggable collector. The two reference collectors pull funds with a signature (ERC-3009 or Permit2) that a facilitator submits. A signature is invisible to a smart wallet's spend policy.

`WalletDepositCollector.deposit(config, amount)` is called by the funder in their own transaction. It records, in transient storage, who is funding and a hash of the exact deposit, calls `x402BatchSettlement.deposit` naming itself as collector, and in the `collect` callback transfers the tokens from the funder to the settlement contract.

- `collect` only accepts calls from the settlement contract, and only for the deposit recorded in the same transaction. Without that binding, anyone could call `x402BatchSettlement.deposit` with a channel they control and pull tokens a user had approved.
- The funder may differ from the channel's payer (an owner can fund an agent's channel). Refunds and withdrawals always return to the payer, as the reference contract defines.

### VenueRegistry and VenueSwap

`VenueSwap.swap` performs a swap through an external venue using calldata supplied by the caller, and treats that calldata as untrusted:

1. the `(target, spender)` pair must be allowlisted in `VenueRegistry`;
2. the spender is approved for exactly `maxIn`, the call is made, and the approval is reset to zero;
3. the amounts are measured as balance changes: `spent <= maxIn` and `received >= minOut`, or the transaction reverts.

The allowlist is necessary and not only defence in depth. Without it a caller could name the token itself as the target and plant an approval.

What the checks do and do not guarantee: a single call can lose at most `maxIn` less the value of `minOut`. They do not judge whether the rate is fair. A venue such as Textile's reactor will fill any validly signed order, including one a malicious caller made themselves, so a contract that lets a hot key supply the calldata must also enforce a rate floor of its own. `PayoutAccount` does.

Initial venues are Textile's `LimitOrderReactor` and `VaultOrderExecutor` on Celo (a Textile quote names which of the two is the spender) and Uniswap v3's `SwapRouter02`, whose USDC/USD₮ pool is deep where Textile's is thin.

### Inbox

The `receiver` of a seller's channels and the `payTo` of their offers. It holds what `settle` sends and gives it up only to its `PayoutAccount`, through `sweep`. It exists so that the contract that swaps is never the contract that receives; see Security notes.

### PayoutAccount and PayoutAccountFactory

`x402BatchSettlement.settle(receiver, token)` sweeps everything claimed for a receiver in one transfer, so each seller needs their own receiver address. A `PayoutAccount` is a minimal-proxy clone created by the factory at an address that commits to its initial configuration.

Buyers may pay in more than one token, and a venue may trade only one of them against the seller's currency. On Celo, Textile quotes cNGN against USD₮ and has no USDC to cNGN corridor, while Uniswap's USDC/USD₮ pool is deep. So a conversion can take two steps, and the account has a **bridge token** (USD₮) between them.

Invariant: tokens leave a `PayoutAccount` only (a) to its `recipient`, or (b) to an allowlisted venue, inside a swap along a **route** the owner approved, at or above that route's rate floor. The proceeds go to the recipient (`payout`) or stay in the account (`exchange`).

- `collect(tokens)` — operator or owner. Settles each token's claimed earnings into the inbox and moves the inbox's balance into the account. It shares the reentrancy lock with the swaps, so it cannot run during one.
- `payout(tokenIn, amountIn, minOut, call)` — operator or owner. Converts into the payout token and forwards to the recipient.
- `exchange(tokenIn, amountIn, minOut, call)` — operator or owner. Converts into the bridge token and keeps it. It always buys the bridge token and can never sell it, so funds move towards the payout and cannot be cycled back and forth at the floor.
- `forward(token, amount)` — operator or owner. Sends a token to the recipient unconverted, for totals under a venue's minimum.
- `setRoute(tokenIn, tokenOut, minRateWad)` — owner. Each conversion has its own floor, in base units so it accounts for decimals. A route with no floor cannot be used at all.
- Owner-only setters for operator, recipient, payout token and bridge token. Ownership transfer is two-step.

A route's floor is the boundary for the operator key: its worst case on one swap is converting at exactly the floor. Total exposure is the gap between market and floor on at most two swaps of the balance held.

The account holds the seller's tokens between `settle` and `payout`. That matters for Textile: a firm quote is only issued to a taker that already holds the sell token. It is also why the two steps cannot be one transaction: the account does not hold USD₮ until the exchange has happened.

### ConfamJobs

A milestone escrow. Each milestone names an exact payout in the local stablecoin and a ceiling in USD₮. `release` succeeds only when:

- the validation registry holds a response from the job's inspector for that milestone's request hash, at or above the pass mark;
- sender, contractor and inspector each hold a fresh Self proof of personhood, and no two of them are the same human;
- the swap delivers the exact payout within the USD₮ ceiling.

Any party may call `release`; the conditions, not the caller, decide. This is specified in detail in its own plan.

## Flows

**Tab, buyer side.** Request → `402` with a `batch-settlement` offer → build the channel config → if the channel is underfunded, the wallet sends `approve` and `WalletDepositCollector.deposit` → sign a cumulative voucher per request with the channel's `payerAuthorizer` key.

**Tab, seller side.** Verify voucher → serve → store the latest voucher. On a schedule: `claim` the latest vouchers → `collect`, which settles each token into the seller's `Inbox` and moves it into the `PayoutAccount` → `exchange` any token that is not the bridge token into it → request a Textile firm quote naming the account as taker → `payout`. The seller receives cNGN whatever the buyer paid in.

**Tab, exit.** Cooperative refund through the seller, or the payer's timed withdrawal after the channel's delay.

## Security notes

- Calldata for swaps is supplied by an offchain party and is never trusted; see `VenueSwap`.
- `PayoutAccount` does not implement ERC-1271. USD₮ on Celo accepts contract signatures for `permit` and `transferWithAuthorization`, so a permissive signature check would let an operator key move the balance anywhere.
- **Why earnings arrive in an `Inbox`.** A swap is judged by the swapping contract's balance changes during the venue call. `x402BatchSettlement.settle` is permissionless, and a venue can run foreign code during a fill: a UniswapX order or a pool can involve a token whose transfer function has a hook. If earnings landed in the account that swaps, a holder of the operator key could make the seller's own incoming money arrive mid-swap and pass it off as the proceeds. Earnings therefore land in a separate inbox and reach the account only through `collect`, which holds the same reentrancy lock as the swaps. The same reasoning is why a seller should not point any other payment stream at the payout account itself.
- **What a venue must not be able to do.** The registry owner can add venues, and the swap checks only bound balance changes. A venue is safe to allow only if it cannot raise the taker's balance of the output token except as the output of the swap. The inbox removes the one known source of such an inflow; a new venue still has to be vetted against this rule, and the owner key should be a multisig before real volume.
- A seller must claim before a payer's timed withdrawal finalises. The settlement agent treats a pending withdrawal as the highest-priority work, and the seller kit defaults to a 24-hour withdrawal delay, not the 15-minute protocol minimum.
- A seller's rate floor is a fixed number and the naira moves. Set too high, it blocks honest payouts; too low, it widens what a stolen operator key could take. The settlement agent reports when the market rate drifts from the floor.
- **A floor is now the rate a thief would get, not a theoretical worst case.** With a public pool allowed as a venue, a holder of the operator key can reliably land a swap at exactly the floor. A token that needs two steps (USDC to USD₮ to cNGN) is exposed to two floors, one after the other. Set the floor of the first step as tightly as the second, and collect often so little is ever held.
- The contracts were reviewed by an independent reviewer twice before deployment. The first review found that a zero rate floor voided the payout invariant; a route with no floor now cannot be used at all, and zero removes a route. The second led to the inbox.

## Hackathon mapping

| Track | What satisfies it |
|---|---|
| Altana Smart Agentic Wallets | The agent acts from an Altana session whose allowlist is `approve` and `WalletDepositCollector.deposit`; the demo shows the cap refusing an over-limit deposit and a revoke stopping the agent |
| Stablecoin Corridors | Every payout is a tagged Textile USD₮ → cNGN conversion inside the product flow, to a recipient outside the team |
| Self Agent ID | `ConfamJobs` gates release on three distinct verified humans and makes first real use of the validation registry |

## Verified on mainnet

- A Textile firm quote that names a plain contract as taker, requested with a self-serve API key. On 4 December 2026 Textile issued such quotes for the demo seller's `PayoutAccount` and the account filled them (transactions `0x51d2a050…b8a2` and `0xdf591cbf…8a43`). Each quote was two orders from two makers, one a vault filled through the vault order executor, in one call to the reactor. Textile holds the taker's balance against a firm quote until it expires, about two minutes, so a second quote cannot be requested in that time.
- A wallet-sent deposit into the deployed `x402BatchSettlement` through `WalletDepositCollector`, vouchers, a claim, and collection through the seller's `Inbox`.

## Unverified

- How an Altana session cap accounts for tokens pulled by an allowlisted contract.
- Whether Celo's attribution indexer credits the Schema 2 suffix the official facilitator writes on claims.
