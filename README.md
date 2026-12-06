# Confam

**Money held in dollars, released when the work is proven, paid out in naira.**

Confam is a settlement layer on [Celo](https://celo.org) for AI agents and the people they work for. It builds on x402's official `batch-settlement` payment scheme and adds what that scheme leaves open: payout in a local stablecoin, deposits a wallet's own spending rules can enforce, and an escrow for work that happens in the physical world.

> Status: built for the Celo **Agents Open for Business** hackathon and **live on Celo mainnet** since 4 December 2026. An agent has paid a seller per request in USDC and the seller has been paid in naira through Textile, with every transaction tagged. Anyone can now do the same from the web app with their own wallet, against a seller that is always on. See [Live on Celo mainnet](#live-on-celo-mainnet) and [A tab anyone can run](#a-tab-anyone-can-run).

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

## Live on Celo mainnet

Deployed on 4 December 2026 at block 84,521,562. Addresses and deployment transactions are in [`deployments/celo.json`](deployments/celo.json).

| Contract | Address | Source |
|---|---|---|
| `VenueRegistry` | [`0x892fAa7FF8bC90F286aF1e9e12a43cCF693f02e7`](https://celoscan.io/address/0x892fAa7FF8bC90F286aF1e9e12a43cCF693f02e7) | [verified](https://repo.sourcify.dev/42220/0x892fAa7FF8bC90F286aF1e9e12a43cCF693f02e7) |
| `PayoutAccountFactory` | [`0xbd8dF91A2F3EbbeB068aD7b5120B3B599aab459A`](https://celoscan.io/address/0xbd8dF91A2F3EbbeB068aD7b5120B3B599aab459A) | [verified](https://repo.sourcify.dev/42220/0xbd8dF91A2F3EbbeB068aD7b5120B3B599aab459A) |
| `PayoutAccount` (implementation) | [`0x93A620D9B51296c11844813dec30231e6B8272C9`](https://celoscan.io/address/0x93A620D9B51296c11844813dec30231e6B8272C9) | [verified](https://repo.sourcify.dev/42220/0x93A620D9B51296c11844813dec30231e6B8272C9) |
| `Inbox` (implementation) | [`0x5420815079A260869654BDE26F30139176Be4904`](https://celoscan.io/address/0x5420815079A260869654BDE26F30139176Be4904) | [verified](https://repo.sourcify.dev/42220/0x5420815079A260869654BDE26F30139176Be4904) |
| `WalletDepositCollector` | [`0xADC24EF255A49E5Ed1E070742Fd5A593C0D66669`](https://celoscan.io/address/0xADC24EF255A49E5Ed1E070742Fd5A593C0D66669) | [verified](https://repo.sourcify.dev/42220/0xADC24EF255A49E5Ed1E070742Fd5A593C0D66669) |
| `x402BatchSettlement` (x402's own, not ours) | [`0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003`](https://celoscan.io/address/0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003) | |

The source of all five is verified on Sourcify as an exact match of both the creation and the runtime bytecode.

The settlement agent's wallet is [`0xe28280d584edc4236bC629a28F51BFF66f220e0F`](https://celoscan.io/address/0xe28280d584edc4236bC629a28F51BFF66f220e0F). It is **agent 10256** on Celo's ERC-8004 identity registry ([registration](https://celoscan.io/tx/0xfa84e4d167cde088f6db0b934231a6cb41f735c6cbb9183ac6e4b85ef69c1a96), [registration file](apps/web/public/.well-known/agent-registration.json), [record](deployments/agent.json)). Every transaction it sends carries the builder code `celo_d9ac5d1d31a2` as an ERC-8021 suffix.

**A real tab, start to finish.** [`apps/demo`](apps/demo) runs a paid API, a buyer agent and the seller's settlement agent against mainnet. The second run, in one pass:

| Step | What happened | Transaction |
|---|---|---|
| Open | The buyer's wallet deposits 1.20 USDC into x402's channel contract | [`0x2786d9ec…f9b8`](https://celoscan.io/tx/0x2786d9ec8894198ca6ef5fd1e94d6a58f47b2f6b966032bef39b83f266f5f9b8) |
| Pay | Five requests at 0.21 USDC, each a signed voucher. About 10 ms each after the first | none |
| Claim | The agent claims the 1.05 USDC the vouchers prove | [`0x9b4829bc…75c8`](https://celoscan.io/tx/0x9b4829bcb817a413a3a40dfbf83066acb824b7f9f2b17a223fcc6c76222d75c8) |
| Collect | Settled into the seller's inbox and moved to the payout account, in one transaction | [`0x50642e56…1042`](https://celoscan.io/tx/0x50642e56994a698bc6cecbcc41dbbcf2961df017fa0ea264543e26f2894a1042) |
| Exchange | 1.05 USDC becomes 1.050731 USD₮ in Uniswap's pool | [`0xbbb2552e…76af`](https://celoscan.io/tx/0xbbb2552e1d3b75213eb1792b7d655b611598c8c95e8102d4598ec407458876af) |
| Pay out | 1.050731 USD₮ becomes **₦1,525.52** on Textile, sent to the seller's wallet | [`0xdf591cbf…8a43`](https://celoscan.io/tx/0xdf591cbfbe75d2669d59f7619a414930eff6f6bb405baa88507be4093fdc8a43) |
| Refund | The buyer closes the tab and gets the unspent 0.15 USDC back | [`0x44e9aacf…c500`](https://celoscan.io/tx/0x44e9aacfbfa93323e6dc34975d5700babdc01141933f6418cf22d6dce4c3c500) |

Each run writes a record with every transaction hash to [`deployments/runs`](deployments/runs).

### A tab anyone can run

A seller is hosted at [`confam-seller-production.up.railway.app`](https://confam-seller-production.up.railway.app/info). It sells live exchange rates for 0.05 to 0.25 dollars a request, takes USDC or USD₮ on a tab, and runs the settlement agent that pays it out in naira. Nothing about it is special-cased: it is [`apps/seller`](apps/seller), the kit's seller and agent behind a small HTTP server.

There are two ways to buy from it.

**From the web app, with a wallet.** The tab on the page has a *Real money* mode. Connect a wallet on Celo, and it puts 1.20 USDC or USD₮ of yours on a tab, buys eight rates with signatures made in the browser, has the seller's agent pay the seller in naira, and refunds what was not spent. The wallet sends one deposit and nothing else. The run below was made that way on 6 December 2026, in a phone-sized browser, paying in USD₮:

| Step | What happened | Transaction |
|---|---|---|
| Open | The visitor's wallet deposits 1.20 USD₮ | [`0xa8841b49…5697`](https://celoscan.io/tx/0xa8841b49917df1397790f1a3cb17b6ed5591d6103e835b6ffdeb696018565697) |
| Pay | Eight requests, 1.10 USD₮ in all, each a voucher signed in the browser. 11 seconds | none |
| Claim | The seller's agent claims the 1.10 USD₮ | [`0xa2b6a51b…ba6e`](https://celoscan.io/tx/0xa2b6a51bd45ef70a429ea548b2b33ad96a16be3b86f0a08fd7011a793454ba6e) |
| Collect | Settled into the seller's inbox and moved to the payout account | [`0xa501ecbd…0d35`](https://celoscan.io/tx/0xa501ecbd32f872cbe92b6de759c138e8fb02c608310a076b642a61a8bf520d35) |
| Pay out | 1.10 USD₮ becomes **₦1,603.31** on Textile, 9 seconds after the claim | [`0x2fe3bf12…bdeb`](https://celoscan.io/tx/0x2fe3bf129b083e990f168e8c9d9509d482c6478ba1d44ecc58bddcd7c631bdeb) |
| Refund | The unspent 0.10 USD₮ goes back to the visitor's wallet | [`0xa08e2212…e157`](https://celoscan.io/tx/0xa08e22124d5bfb044ba43c6b74462dd298e5945d4fe3f8298002a27f8329e157) |

The page is built on the same kit a developer installs. The key that signs vouchers is made in the browser, holds no money, and is saved before the deposit, and the page asks the settlement contract on every visit, so a reload or a closed browser cannot orphan money on a tab. If a wallet reports a deposit as failed, the page looks for it on the chain before it says nothing moved.

**From code, with an agent.** `pnpm --filter @confam/demo buy` does the same from Node with the keys in `.env`. See [Using the kit](#using-the-kit) to do it from your own project.

**What the first run taught us.** The first tab's claim was mined, and the agent's very next read said there was nothing to collect. The public RPC spreads requests over several nodes, and at the same instant they disagreed by up to four blocks: the read had been answered, correctly, by a node still in the past. The money was safe in the settlement contract and was paid out on a later tick ([`0x51d2a050…b8a2`](https://celoscan.io/tx/0x51d2a0509884cbac5bcc90940b2e16d1d79d847937eaeca9ccff683ec3abb8a2), ₦1,525.29). The kit now ships [`readYourWritesHttp`](packages/sdk/src/read-your-writes.ts), a transport that sends each state read in one batch with `eth_blockNumber` and asks again until the answering node has reached the client's own last transaction. The agent also sends a firm quote again if the venue refuses it at first, and holds the balance instead of stopping if it is refused for good.

## Repository layout

```
contracts/        Solidity (Foundry). Sources, tests, deploy script.
packages/sdk/     TypeScript kit: buyer, seller, settlement agent, facilitator, venues.
apps/demo/        Runs a real tab end to end with your own keys, on mainnet or a fork.
apps/seller/      The hosted seller: sells live rates on tabs and runs the agent that pays it out.
apps/web/         Web app (Next.js): landing page and a tab you can run, in practice or with real money.
deployments/      Mainnet addresses, the demo seller's configuration, and a record of every run.
docs/             Design and implementation plans.
```

## Using the kit

Install it from this repository. It is not on npm yet, and there is nothing to clone:

```sh
pnpm add "github:martinvibes/confam#path:/packages/sdk" viem
```

The kit ships as TypeScript source, so run it with something that reads TypeScript: `tsx`, Bun, Vite, or Next.js with `transpilePackages: ["@confam/sdk"]`.

A buyer agent pays any x402 `batch-settlement` seller. The first request opens a tab from the wallet; every request after that is a signed voucher and no transaction. This buys a live naira rate from the hosted seller:

```ts
import { createBuyer, readYourWritesHttp, viemDepositSender } from "@confam/sdk";
import { createPublicClient, createWalletClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";

const SELLER = "https://confam-seller-production.up.railway.app";
const payer = privateKeyToAccount(process.env.BUYER_PRIVATE_KEY as `0x${string}`); // holds USDC and a little CELO
const transport = readYourWritesHttp("https://forno.celo.org");
const publicClient = createPublicClient({ chain: celo, transport });
const walletClient = createWalletClient({ account: payer, chain: celo, transport });

const buyer = createBuyer({
  payer,                                               // the wallet that owns the tab
  voucherSigner: privateKeyToAccount(generatePrivateKey()), // signs vouchers, holds no funds
  publicClient,
  sender: viemDepositSender({ walletClient, publicClient, confirmations: 5 }),
  collector: "0xADC24EF255A49E5Ed1E070742Fd5A593C0D66669", // WalletDepositCollector on Celo
  tabSize: 1_200_000n,                                 // 1.20 USDC
});

const rate = await (await buyer.fetch(`${SELLER}/tab/usdc/naira`)).json(); // 0.05 USDC, no transaction after the first
await fetch(`${SELLER}/settle`, { method: "POST" });   // ask the seller's agent to settle now instead of on its timer
await buyer.closeTab(`${SELLER}/tab/usdc/naira`);      // refund what was not spent
```

Keep the voucher key if the process may restart, and give `createBuyer` a durable `storage`. Three more calls cover the cases around a request:

| Call | What it is for |
|---|---|
| `buyer.openTab(url)` | Makes the deposit now, as a step of its own, without buying anything. |
| `buyer.readTab(url)` | Reads the tab from the settlement contract and brings the buyer's record up to date. This is how a tab left open by an earlier run is found before asking for its refund. |
| `viemDepositSender({ confirmations })` | How deep the approval and the deposit must be before the next step. Raise it on a public RPC, where the seller may read from a node a few blocks behind yours. |

In a browser, import from `@confam/sdk/buyer`, which leaves the seller's code out of the bundle.

A seller prices a route in USD₮ and is paid in cNGN. The settlement agent does the back-office work.

```ts
import {
  celoPaymentTokens, celoPayoutTokens, createSeller, onlyPairs, SettlementAgent,
  TextileClient, textileVenue, uniswapV3Venue,
} from "@confam/sdk";

const { USDT, USDC } = celoPaymentTokens;
const naira = celoPayoutTokens.cNGN;
const seller = await createSeller({ inbox, operator, facilitator, publicClient, tokens: [USDT, USDC] });
// register routes with seller.resourceServer; list seller.accept(1_000n, USDT) and seller.accept(1_000n, USDC)
// in a route's accepts to let the buyer choose what to pay in

const agent = new SettlementAgent({
  channelManagers: seller.channelManagers,
  payoutAccount, publicClient, operatorWallet,
  // Say where each leg may trade: Textile for the naira, a Uniswap pool only to turn USDC into USD₮.
  venues: [
    onlyPairs(textileVenue({ client: new TextileClient({ apiKey }) }), [{ tokenIn: USDT.address, tokenOut: naira.address }]),
    onlyPairs(uniswapV3Venue(pool), [{ tokenIn: USDC.address, tokenOut: USDT.address }]),
  ],
  dataSuffix,
});
const report = await agent.tick(); // claim, collect, swap USDC to USD₮ if needed, pay out above the seller's floor
```

On a public RPC, build every client on one shared `readYourWritesHttp(rpcUrl)` transport. Public endpoints answer from several nodes that are not all at the same block, and without it a read can come from before a transaction the agent has just sent.

## Quick start

Requires Node 22, pnpm 10 and [Foundry](https://getfoundry.sh) 1.2.2 (`foundryup -i v1.2.2`; CI pins the same version so formatting checks agree).

```sh
pnpm install
pnpm build:all      # compile contracts, type-check the kit, build the site
pnpm test           # contracts, kit and web app tests, offline, no secrets
```

Run the web app locally:

```sh
pnpm --filter @confam/web dev   # http://localhost:3210
```

It needs no keys. The rates come from Textile's public preview endpoint. In *Practice* mode the vouchers the tab signs use the same EIP-712 domain and type the settlement contract verifies, and the onchain steps are simulated in the browser and labelled as such. In *Real money* mode nothing is simulated: the page talks to the hosted seller, or to the one named in `NEXT_PUBLIC_SELLER_URL` at build time.

Build and serve it the way it is hosted:

```sh
pnpm build   # exports the site to apps/web/out and bundles the server to apps/web/dist/serve.mjs
pnpm start   # http://localhost:3210, or $PORT
```

The site is exported as static files. The one live thing is the rate, and Textile does not let a browser read its prices directly, so [`apps/web/server`](apps/web/server) is a small Node server that serves the files and answers `/api/rate`. It has no framework and no dependencies, and idles under 60 MB where the Next.js server needs over 100, which is what lets it run on a host with a 105 MB memory limit. [`railpack.json`](railpack.json) tells a Railpack host how to start it.

Run a real tab with your own keys. Copy `.env.example` to `.env`, fund the deployer wallet with a few CELO and about 1.50 USDC, and rehearse on a fork before spending anything:

```sh
anvil --fork-url https://forno.celo.org --port 8599
CELO_RPC_URL=http://127.0.0.1:8599 POOL_PAYOUT=1 pnpm --filter @confam/demo tab   # rehearsal
pnpm --filter @confam/demo tab      # mainnet: a 1.20 USDC tab, 1.05 of it spent, paid out in naira
pnpm --filter @confam/demo settle   # run the settlement agent again, for example after a held payout
pnpm --filter @confam/demo register # give the agent wallet its ERC-8004 identity, once
pnpm --filter @confam/demo buy      # mainnet: buy eight rates from the hosted seller on a 1.20 USDC tab
pnpm --filter @confam/demo recycle  # swap the naira the demo seller was paid back into dollars for another run
```

Run the seller yourself, with the operator key of your own payout account and a Textile key in `.env`:

```sh
pnpm --filter @confam/seller dev                                          # http://localhost:3220
SELLER_URL=http://127.0.0.1:3220 PAY_IN=USDT pnpm --filter @confam/demo buy
```

It keeps the vouchers it is owed on disk (`DATA_DIR`), pays out when a dollar or more is owed, sweeps every 15 minutes, and stops taking new tabs when its agent is low on gas. [`apps/seller/deploy.sh`](apps/seller/deploy.sh) puts it on a Railpack host such as Railway.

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
- [x] Kit: buyer, seller, settlement agent, Textile and Uniswap venues, ERC-8004 registration, 78 offline tests
- [x] Pay in USD₮, USDC or USA₮; be paid in cNGN, IDRX, wARS or wBRL, with a rate floor per conversion
- [x] A `batch-settlement` facilitator for Celo, usable in process or over HTTP
- [x] End-to-end test of the whole product on a fork of Celo mainnet
- [x] Web app: live rates from Textile, a tab you can run in any of three dollars and four local currencies with real voucher signatures, and a dependency-free server to host it, 85 tests
- [x] Mainnet deployment, source verified, and two real tabs paid in USDC and paid out in naira through Textile, every transaction tagged
- [x] The settlement agent registered on the ERC-8004 identity registry as agent 10256
- [x] A transport that reads its own writes on a load-balanced public RPC
- [x] A hosted seller with its own settlement agent, paid on tabs in USDC or USD₮ and paid out in naira, 37 tests
- [x] Real-money mode in the web app: a visitor's own wallet opens a tab on mainnet, pays per request and is refunded
- [ ] `ConfamJobs` escrow

## Tokens

| | Tokens | Notes |
|---|---|---|
| Buyers pay in | USD₮, USDC, USA₮ | USD₮ is the bridge: the token Textile trades against local currencies. Others are swapped into it first. |
| Sellers are paid in | cNGN, IDRX, wARS, wBRL | Whatever Textile has depth for against USD₮. Depth moves a lot: on the morning of 4 December 2026 it was about $32,000 for cNGN, $230,000 for IDRX, $11,000 for wARS and $13 for wBRL, and that evening about $4 for cNGN. A payout larger than the depth waits for the next tick. |

A seller sets one rate floor per conversion they allow, and nothing else can run. USDC to USD₮ to cNGN and USD₮ to cNGN have both run on mainnet; the other currencies are supported by configuration and have not been run end to end.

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

**Textile quotes a contract as taker, on mainnet.** This was the one thing a fork could not show. With a self-serve API key, Textile issued firm quotes naming a Confam `PayoutAccount` as the taker, and the account filled them: [`0x51d2a050…b8a2`](https://celoscan.io/tx/0x51d2a0509884cbac5bcc90940b2e16d1d79d847937eaeca9ccff683ec3abb8a2) and [`0xdf591cbf…8a43`](https://celoscan.io/tx/0xdf591cbfbe75d2669d59f7619a414930eff6f6bb405baa88507be4093fdc8a43). Each quote was split across two makers, one of them a vault, and filled in a single call.

What is still unverified is listed in [docs/design.md](docs/design.md#unverified).

## Built during the hackathon

All code in this repository was written from 3 December 2026, inside the hackathon window that opened on 20 November 2026. The vendored file `contracts/test/vendor/x402/x402BatchSettlement.sol` is the unmodified x402 reference contract (MIT, Coinbase), used only so tests run offline.

## Licence

MIT. See [LICENSE](LICENSE).
