// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

import {Inbox} from "../src/Inbox.sol";
import {PayoutAccount} from "../src/PayoutAccount.sol";
import {PayoutAccountFactory} from "../src/PayoutAccountFactory.sol";
import {VenueRegistry} from "../src/VenueRegistry.sol";
import {WalletDepositCollector} from "../src/WalletDepositCollector.sol";
import {IX402BatchSettlement} from "../src/interfaces/IX402BatchSettlement.sol";
import {VenueSwap} from "../src/libraries/VenueSwap.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockVenue} from "./mocks/MockVenue.sol";
import {VenueSwapHarness} from "./mocks/VenueSwapHarness.sol";
import {x402BatchSettlement} from "./vendor/x402/x402BatchSettlement.sol";

/// @notice Why a seller's earnings arrive in an inbox and not in the account that swaps them.
///
/// @dev A swap is judged by the swapping contract's own balance changes. `x402BatchSettlement.settle` is
///      permissionless, so a venue that runs foreign code during a fill can make a seller's claimed earnings
///      arrive mid-swap. These tests run that attack against the unmodified reference contract.
contract InboxTest is Test {
    IX402BatchSettlement internal settlement;
    WalletDepositCollector internal collector;
    VenueRegistry internal registry;
    PayoutAccountFactory internal factory;
    PayoutAccount internal account;
    Inbox internal inbox;
    MockVenue internal venue;
    MockERC20 internal usdt;
    MockERC20 internal usdc;
    MockERC20 internal ngn;

    address internal buyer = makeAddr("buyer");
    address internal voucherSigner;
    uint256 internal voucherKey;
    address internal seller = makeAddr("seller");
    address internal operator = makeAddr("operator");
    address internal recipient = makeAddr("recipient");
    address internal stranger = makeAddr("stranger");

    uint256 internal constant PEG_FLOOR_WAD = 0.99e18;
    uint128 internal constant PENDING = 5_000_000; // 5 USD₮ claimed for the seller and not yet settled

    function setUp() public {
        (voucherSigner, voucherKey) = makeAddrAndKey("voucherSigner");

        settlement = IX402BatchSettlement(address(new x402BatchSettlement()));
        collector = new WalletDepositCollector(settlement);
        registry = new VenueRegistry(address(this));
        factory = new PayoutAccountFactory(registry, settlement);
        venue = new MockVenue();
        registry.setVenue(address(venue), address(venue), true);

        usdt = new MockERC20("Tether USD", "USDT", 6);
        usdc = new MockERC20("USD Coin", "USDC", 6);
        ngn = new MockERC20("Naira", "NGN", 6);

        PayoutAccount.Route[] memory routes = new PayoutAccount.Route[](2);
        routes[0] = PayoutAccount.Route({tokenIn: usdt, tokenOut: ngn, minRateWad: 1400e18});
        routes[1] = PayoutAccount.Route({tokenIn: usdc, tokenOut: usdt, minRateWad: PEG_FLOOR_WAD});
        (address accountAddress, address inboxAddress) = factory.create(
            PayoutAccount.Config({
                owner: seller,
                operator: operator,
                recipient: recipient,
                payoutToken: ngn,
                bridgeToken: usdt,
                routes: routes
            }),
            bytes32(0)
        );
        account = PayoutAccount(accountAddress);
        inbox = Inbox(inboxAddress);

        // The seller has 5 USDC in the account from an earlier collection, and 5 USD₮ of earnings that
        // have been claimed on a USD₮ tab but not yet settled.
        usdc.mint(address(account), 5e6);
        _claimFor(address(inbox), PENDING);
    }

    /// Opens a USD₮ channel to `receiver`, funds it, and claims a voucher so that `amount` is owed to
    /// `receiver` and can be pushed to it by anyone calling `settle`.
    function _claimFor(address receiver, uint128 amount) internal {
        IX402BatchSettlement.ChannelConfig memory channel = IX402BatchSettlement.ChannelConfig({
            payer: buyer,
            payerAuthorizer: voucherSigner,
            receiver: receiver,
            receiverAuthorizer: operator,
            token: address(usdt),
            withdrawDelay: 15 minutes,
            salt: bytes32(uint256(uint160(receiver)))
        });
        usdt.mint(buyer, amount);
        vm.startPrank(buyer);
        usdt.approve(address(collector), amount);
        bytes32 channelId = collector.deposit(channel, amount);
        vm.stopPrank();

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(voucherKey, settlement.getVoucherDigest(channelId, amount));
        IX402BatchSettlement.VoucherClaim[] memory claims = new IX402BatchSettlement.VoucherClaim[](1);
        claims[0] = IX402BatchSettlement.VoucherClaim({
            voucher: IX402BatchSettlement.Voucher({channel: channel, maxClaimableAmount: amount}),
            signature: abi.encodePacked(r, s, v),
            totalClaimed: amount
        });
        vm.prank(operator);
        settlement.claim(claims);
    }

    /// A fill that takes the USDC, pays nothing, and makes the seller's own earnings arrive mid-swap.
    function _takeUsdcAndSettleTo(
        address receiver
    ) internal view returns (VenueSwap.Call memory) {
        return VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(
                MockVenue.fillAndCall,
                (usdc, 5e6, address(settlement), abi.encodeCall(IX402BatchSettlement.settle, (receiver, address(usdt))))
            )
        });
    }

    function _tokens(
        IERC20 token
    ) internal pure returns (IERC20[] memory tokens) {
        tokens = new IERC20[](1);
        tokens[0] = token;
    }

    // ------------------------------------------------------------- the attack

    /// The hazard, shown on a contract that receives earnings and swaps from the same address: the seller's
    /// own incoming 5 USD₮ is measured as the proceeds of selling 5 USDC, and the venue keeps the USDC.
    function test_withoutAnInbox_earningsArrivingMidSwapPassAsProceeds() public {
        VenueSwapHarness naive = new VenueSwapHarness(registry);
        usdc.mint(address(naive), 5e6);
        _claimFor(address(naive), PENDING);

        (uint256 spent, uint256 received) = naive.swap(usdc, usdt, 5e6, 4.95e6, _takeUsdcAndSettleTo(address(naive)));

        assertEq(spent, 5e6);
        assertEq(received, 5e6, "money that was already the seller's is counted as swap output");
        assertEq(usdc.balanceOf(address(venue)), 5e6, "and the venue walks away with what was sold");
    }

    /// The same trade against a real payout account. The earnings land in the inbox, the account's balance
    /// of the bridge token does not move, and the swap fails its floor.
    function test_exchange_earningsArrivingMidSwapAreNotCountedAsProceeds() public {
        vm.expectRevert(abi.encodeWithSelector(PayoutAccount.RateBelowFloor.selector, 0, 5e6, PEG_FLOOR_WAD));
        vm.prank(operator);
        account.exchange(usdc, 5e6, 0, _takeUsdcAndSettleTo(address(inbox)));

        assertEq(usdc.balanceOf(address(account)), 5e6, "nothing was sold");
        assertEq(usdc.balanceOf(address(venue)), 0);
    }

    /// `collect` is the only way earnings enter the account, and it shares the swap's lock. Here even an
    /// operator that is itself a contract cannot pull the inbox in from inside a fill.
    function test_collect_cannotRunDuringASwap() public {
        vm.prank(seller);
        account.setOperator(address(venue));
        settlement.settle(address(inbox), address(usdt));

        VenueSwap.Call memory call = VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(
                MockVenue.fillAndCall, (usdc, 5e6, address(account), abi.encodeCall(PayoutAccount.collect, (_tokens(usdt))))
            )
        });

        vm.expectRevert(
            abi.encodeWithSelector(
                VenueSwap.VenueCallFailed.selector,
                abi.encodeWithSelector(ReentrancyGuardTransient.ReentrancyGuardReentrantCall.selector)
            )
        );
        vm.prank(seller);
        account.exchange(usdc, 5e6, 0, call);

        assertEq(usdt.balanceOf(address(inbox)), PENDING, "the earnings are still in the inbox");
    }

    // ------------------------------------------------------------------ collect

    function test_collect_settlesAndMovesEarningsIntoTheAccount() public {
        vm.expectEmit(true, false, false, true, address(account));
        emit PayoutAccount.Collected(address(usdt), PENDING);

        vm.prank(operator);
        uint256[] memory amounts = account.collect(_tokens(usdt));

        assertEq(amounts[0], PENDING);
        assertEq(usdt.balanceOf(address(account)), PENDING);
        assertEq(usdt.balanceOf(address(inbox)), 0);
    }

    function test_collect_withNothingToCollectMovesNothing() public {
        vm.startPrank(operator);
        account.collect(_tokens(usdt));
        uint256[] memory amounts = account.collect(_tokens(usdt));
        vm.stopPrank();

        assertEq(amounts[0], 0);
        assertEq(usdt.balanceOf(address(account)), PENDING);
    }

    function test_collect_revertsForStranger() public {
        vm.expectRevert(PayoutAccount.NotOperator.selector);
        vm.prank(stranger);
        account.collect(_tokens(usdt));
    }

    // -------------------------------------------------------------------- inbox

    function test_sweep_onlyTheAccount() public {
        settlement.settle(address(inbox), address(usdt));

        vm.expectRevert(Inbox.NotAccount.selector);
        vm.prank(operator);
        inbox.sweep(usdt);

        assertEq(usdt.balanceOf(address(inbox)), PENDING);
    }

    function test_inbox_cannotBeInitializedTwice() public {
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        inbox.initialize(stranger);

        Inbox implementation = Inbox(factory.INBOX_IMPLEMENTATION());
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        implementation.initialize(stranger);
    }
}
