# Settlement Contracts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the contracts that let a seller on Celo receive x402 batch-settlement earnings in a local stablecoin, and let a buyer fund a channel from their own wallet transaction.

**Architecture:** User funds stay in the reference `x402BatchSettlement` contract. Confam adds a deposit collector driven by the funder's own transaction, a per-seller payout account that is the channel's receiver, and a guarded swap library that treats venue calldata as untrusted input.

**Tech Stack:** Solidity 0.8.28 (Cancun), Foundry, OpenZeppelin Contracts 5.6, pnpm workspaces.

**Spec:** [docs/design.md](../design.md)

## Global Constraints

- Solidity `0.8.28`, `evm_version = "cancun"`, optimizer 200 runs.
- Dependencies come from `node_modules` (pnpm), so a clean clone builds with `pnpm install && pnpm build` and no git submodules.
- `forge test` with no environment variables must pass offline. Fork tests live in `contracts/test/fork/` and skip themselves unless `CELO_RPC_URL` is set.
- Token transfers and approvals use `SafeERC20`; approvals use `forceApprove` (USD₮ rejects non-zero to non-zero).
- Custom errors, not revert strings. NatSpec on every external function.
- Reference contract address on Celo: `0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003`. It is vendored unmodified (one import path changed) under `contracts/test/vendor/x402/` for offline tests only and is never deployed by this repo.
- Commit after every task with a Conventional Commits message.

## Review Focus

1. A caller passes venue calldata that moves tokens somewhere other than the swap (for example `approve` on the token itself): the swap must revert, not lose funds.
2. Someone calls `x402BatchSettlement.deposit` directly, naming `WalletDepositCollector` and a victim who has an open approval: the collector must refuse.
3. A venue pulls the full allowance and returns less than the floor: `payout` must revert and leave balances unchanged.
4. A token that returns no boolean and rejects non-zero to non-zero approvals (USD₮ behaviour): approvals and transfers must still work.
5. `PayoutAccount.initialize` called twice, or on the implementation itself: must revert.

Each item has a named test in the task that owns the code.

---

### Task 1: Workspace and Foundry project

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `.gitignore`, `.editorconfig`, `.nvmrc`, `LICENSE`, `README.md`
- Create: `contracts/package.json`, `contracts/foundry.toml`, `contracts/remappings.txt`
- Create: `.github/workflows/ci.yml`
- Create: `contracts/src/interfaces/IX402BatchSettlement.sol`

**Interfaces:**
- Produces: `IX402BatchSettlement` with `struct ChannelConfig { address payer; address payerAuthorizer; address receiver; address receiverAuthorizer; address token; uint40 withdrawDelay; bytes32 salt; }`, `deposit(ChannelConfig,uint128,address,bytes)`, `settle(address,address)`, `getChannelId(ChannelConfig) returns (bytes32)`, `channels(bytes32) returns (uint128 balance, uint128 totalClaimed)`.
- Produces: root scripts `build`, `test`, `lint`; contracts scripts `build` (`forge build`), `test` (`forge test`).

- [ ] **Step 1:** Write the workspace files and `contracts/foundry.toml` with the Global Constraints values. Remappings: `@openzeppelin/contracts/=node_modules/@openzeppelin/contracts/`, `forge-std/=node_modules/forge-std/src/`.
- [ ] **Step 2:** Add `IX402BatchSettlement.sol`.
- [ ] **Step 3:** Run `pnpm install && pnpm --filter @confam/contracts build`. Expected: compiles the vendored reference contract with no errors.
- [ ] **Step 4:** Commit: `chore: scaffold workspace and foundry project`.

### Task 2: VenueRegistry and VenueSwap

**Files:**
- Create: `contracts/src/VenueRegistry.sol`, `contracts/src/libraries/VenueSwap.sol`
- Create: `contracts/test/mocks/MockERC20.sol`, `contracts/test/mocks/MockTether.sol`, `contracts/test/mocks/MockVenue.sol`, `contracts/test/mocks/VenueSwapHarness.sol`
- Test: `contracts/test/VenueRegistry.t.sol`, `contracts/test/VenueSwap.t.sol`

**Interfaces:**
- Produces: `VenueRegistry(address initialOwner)`, `setVenue(address target, address spender, bool allowed)` (owner only, emits `VenueSet`), `isVenue(address target, address spender) returns (bool)`.
- Produces: `VenueSwap.Call { address target; address spender; bytes data; }` and `VenueSwap.swap(VenueRegistry registry, IERC20 tokenIn, IERC20 tokenOut, uint256 maxIn, uint256 minOut, Call calldata call) internal returns (uint256 spent, uint256 received)`.
- Produces errors: `VenueNotAllowed(address target, address spender)`, `VenueCallFailed(bytes returndata)`, `SameToken()`, `SpentTooMuch(uint256 spent, uint256 maxIn)`, `ReceivedTooLittle(uint256 received, uint256 minOut)`.
- Produces mocks: `MockTether` (no return values; `approve` reverts on non-zero to non-zero), `MockVenue.fill(IERC20 tokenIn, uint256 amountIn, IERC20 tokenOut, uint256 amountOut)` which pulls `amountIn` from the caller and sends `amountOut` from its own balance.

- [ ] **Step 1:** Write failing tests:
  - `test_setVenue_onlyOwner`, `test_setVenue_emitsAndStores`
  - `test_swap_happyPath_returnsDeltas`
  - `test_swap_revertsWhenVenueNotAllowed`
  - `test_swap_revertsWhenTargetIsTokenIn` (Review Focus 1: target is the token, data is `approve(attacker, max)`; expects `VenueNotAllowed`)
  - `test_swap_revertsWhenReceivedBelowMinOut` (Review Focus 3)
  - `test_swap_resetsAllowanceToZero`
  - `test_swap_worksWithTetherLikeToken_twiceInARow` (Review Focus 4)
  - `test_swap_revertsOnSameToken`
  - `test_swap_bubblesVenueRevert`
- [ ] **Step 2:** Run `forge test --match-contract "Venue"`. Expected: compile failure, contracts missing.
- [ ] **Step 3:** Implement `VenueRegistry` (`Ownable2Step`) and `VenueSwap.swap`: check allowlist, record both balances, `forceApprove(spender, maxIn)`, low-level `call`, `forceApprove(spender, 0)`, compute deltas, enforce bounds.
- [ ] **Step 4:** Run the tests. Expected: all pass.
- [ ] **Step 5:** Commit: `feat(contracts): add venue registry and guarded swap`.

### Task 3: PayoutAccount and PayoutAccountFactory

**Files:**
- Create: `contracts/src/PayoutAccount.sol`, `contracts/src/PayoutAccountFactory.sol`
- Test: `contracts/test/PayoutAccount.t.sol`, `contracts/test/PayoutAccountFactory.t.sol`

**Interfaces:**
- Consumes: `VenueRegistry`, `VenueSwap` from Task 2.
- Produces: `PayoutAccount(VenueRegistry registry)` (implementation; initialisers disabled), `struct Config { address owner; address operator; address recipient; IERC20 payoutToken; uint256 minRateWad; }`, `initialize(Config calldata)`, `payout(IERC20 tokenIn, uint256 amountIn, uint256 minOut, VenueSwap.Call calldata call) returns (uint256 spent, uint256 received)`, `forward(IERC20 token, uint256 amount)`, `setOperator(address)`, `setRecipient(address)`, `setPayoutToken(IERC20)`, `setMinRateWad(uint256)`, `transferOwnership(address)`.
- Produces events: `PaidOut(address indexed tokenIn, uint256 spent, address indexed payoutToken, uint256 received, address indexed recipient)`, `Forwarded(address indexed token, uint256 amount, address indexed recipient)`, and one event per setter.
- Produces errors: `NotOwner()`, `NotOperator()`, `ZeroAddress()`, `RateBelowFloor(uint256 received, uint256 spent, uint256 minRateWad)`.
- Produces: `PayoutAccountFactory(VenueRegistry registry)`, `IMPLEMENTATION()`, `create(PayoutAccount.Config calldata config, bytes32 salt) returns (address account)`, `predict(PayoutAccount.Config calldata config, bytes32 salt) returns (address)`, event `AccountCreated(address indexed account, address indexed owner, address indexed recipient, address payoutToken)`. The clone salt is `keccak256(abi.encode(config, salt))`.

- [ ] **Step 1:** Write failing tests:
  - `test_initialize_setsConfig`, `test_initialize_revertsSecondTime`, `test_implementation_cannotBeInitialized` (Review Focus 5)
  - `test_payout_convertsAndForwardsToRecipient`
  - `test_payout_revertsBelowRateFloor` (rate floor uses `spent`, not `amountIn`)
  - `test_payout_revertsForStranger`, `test_payout_allowedForOwnerAndOperator`
  - `test_payout_leavesUnspentInputInAccount`
  - `test_forward_sendsOnlyToRecipient`, `test_forward_revertsForStranger`
  - `test_setters_onlyOwner_andEmit`
  - `test_create_addressMatchesPredict`, `test_create_sameConfigTwice_reverts`, `test_create_differentConfig_differentAddress`
- [ ] **Step 2:** Run `forge test --match-contract "PayoutAccount"`. Expected: compile failure.
- [ ] **Step 3:** Implement both contracts. `PayoutAccount` uses `Initializable` and `ReentrancyGuardTransient`; the registry is an immutable set in the implementation constructor. The factory uses `Clones.cloneDeterministic`.
- [ ] **Step 4:** Run the tests. Expected: all pass.
- [ ] **Step 5:** Commit: `feat(contracts): add per-seller payout account and factory`.

### Task 4: WalletDepositCollector

**Files:**
- Create: `contracts/src/WalletDepositCollector.sol`
- Test: `contracts/test/WalletDepositCollector.t.sol`

**Interfaces:**
- Consumes: `IX402BatchSettlement`, `IDepositCollector`, vendored `x402BatchSettlement` (tests only).
- Produces: `WalletDepositCollector(IX402BatchSettlement settlement)`, `SETTLEMENT()`, `deposit(IX402BatchSettlement.ChannelConfig calldata config, uint128 amount) returns (bytes32 channelId)`, `collect(address payer, address token, uint256 amount, bytes32 channelId, bytes calldata collectorData)`.
- Produces errors: `OnlySettlement()`, `NoDepositInProgress()`, `DepositMismatch()`, `ReentrantDeposit()`.

- [ ] **Step 1:** Write failing tests against a locally deployed reference contract:
  - `test_deposit_fundsChannelFromCaller` (channel balance equals amount; caller's token balance drops by amount)
  - `test_deposit_funderMayDifferFromPayer`
  - `test_deposit_topUpAddsToBalance`
  - `test_collect_revertsWhenNotSettlement`
  - `test_directSettlementDeposit_cannotPullVictimApproval` (Review Focus 2: victim approved the collector; attacker calls `settlement.deposit` with attacker-controlled config; expects `NoDepositInProgress`)
  - `test_deposit_worksWithTetherLikeToken`
- [ ] **Step 2:** Run `forge test --match-contract WalletDepositCollector`. Expected: compile failure.
- [ ] **Step 3:** Implement with two `transient` state variables: the funder and `keccak256(abi.encode(payer, token, amount, channelId))`. `collect` checks the caller and the hash, clears the hash, then `safeTransferFrom(funder, SETTLEMENT, amount)`.
- [ ] **Step 4:** Run the tests. Expected: all pass.
- [ ] **Step 5:** Commit: `feat(contracts): add wallet-driven deposit collector`.

### Task 5: End-to-end channel test

**Files:**
- Test: `contracts/test/EndToEnd.t.sol`

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1:** Write `test_tab_depositVoucherClaimSettlePayout`: buyer deposits 5.000000 through the collector; the payer-authorizer key signs a voucher for 1.250000 over `getVoucherDigest`; the receiver-authorizer calls `claim`; anyone calls `settle`; the operator calls `payout` through `MockVenue` at 1,447 local units per dollar unit. Assert the recipient holds 1,808.750000 of the local token, the account holds zero, and the channel shows `totalClaimed == 1_250_000`.
- [ ] **Step 2:** Write `test_tab_refundReturnsRemainderToPayer`: after the claim above, the receiver-authorizer calls `refund`; assert the payer holds 3.750000.
- [ ] **Step 3:** Run `forge test`. Expected: all pass.
- [ ] **Step 4:** Commit: `test(contracts): cover the full tab lifecycle`.

### Task 6: Celo fork tests and deploy script

**Files:**
- Test: `contracts/test/fork/CeloFork.t.sol`
- Create: `contracts/script/Deploy.s.sol`, `contracts/src/CeloAddresses.sol`

**Interfaces:**
- Produces: `CeloAddresses` library with `SETTLEMENT`, `USDT`, `CNGN`, `TEXTILE_REACTOR`, `TEXTILE_VAULT_EXECUTOR` constants.
- Produces: `Deploy.run()` deploying `VenueRegistry`, allowlisting both Textile venues, then `PayoutAccountFactory` and `WalletDepositCollector`, logging addresses.

- [ ] **Step 1:** Write `test_fork_depositIntoRealSettlementContract`: on a Celo fork, deploy the collector against the real settlement address, fund a wallet with real USD₮ via `deal`, deposit, and assert `channels(channelId).balance`.
- [ ] **Step 2:** Write `test_fork_realTokensThroughPayoutAccount`: settle real USD₮ into a `PayoutAccount` and pay out real cNGN through `MockVenue`.
- [ ] **Step 3:** Run `CELO_RPC_URL=https://forno.celo.org forge test --match-path "test/fork/*"`. Expected: pass. Run `forge test` with the variable unset. Expected: fork tests reported as skipped, everything else passes.
- [ ] **Step 4:** Write the deploy script and run it with `forge script --fork-url` (simulation only, no broadcast). Expected: three addresses logged.
- [ ] **Step 5:** Commit: `test(contracts): add celo fork tests and deploy script`.

### Task 7: Replay real Textile fills through PayoutAccount (added during execution)

**Files:**
- Test: `contracts/test/fork/TextileReplay.t.sol`
- Create: `contracts/test/fork/fixtures/textile-fill-0x3d87452f.hex`, `contracts/test/fork/fixtures/textile-fill-0x5f79064d.hex`

**Interfaces:**
- Consumes: `PayoutAccount`, `VenueRegistry`, `VenueSwap`, `CeloAddresses`.

A Textile order can only be filled by the taker its maker signed for, so a fork test cannot invent one. Each case forks Celo at the block before a real USD₮ → cNGN fill, etches `PayoutAccount` code at the original taker's address, and sends the original calldata to the live reactor through `payout`.

- [ ] **Step 1:** Save the input of mainnet transactions `0x3d87452f…0581` (block 84,445,431; 1.107637 USD₮ for 1,600 cNGN) and `0x5f79064d…373b` (block 84,462,050; 199.57 USD₮ for 288,252.060438 cNGN) as fixtures.
- [ ] **Step 2:** Write `test_fork_replay_smallExactOutputFill`, `test_fork_replay_largerFill` and `test_fork_replay_revertsWhenCallerWantsMoreThanTheOrderPays`. Assert `spent`, `received`, the seller's cNGN balance, the taker's USD₮ balance change and a zero residual allowance.
- [ ] **Step 3:** Run `CELO_RPC_URL=https://forno.celo.org forge test --match-contract TextileReplay`. Expected: 3 pass. With the variable unset: 3 skipped.
- [ ] **Step 4:** Commit: `test(contracts): replay real textile fills through the payout account`.
