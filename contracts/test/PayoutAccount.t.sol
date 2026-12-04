// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";

import {Inbox} from "../src/Inbox.sol";
import {PayoutAccount} from "../src/PayoutAccount.sol";
import {PayoutAccountFactory} from "../src/PayoutAccountFactory.sol";
import {VenueRegistry} from "../src/VenueRegistry.sol";
import {IX402BatchSettlement} from "../src/interfaces/IX402BatchSettlement.sol";
import {VenueSwap} from "../src/libraries/VenueSwap.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockTether} from "./mocks/MockTether.sol";
import {MockVenue} from "./mocks/MockVenue.sol";

contract PayoutAccountTest is Test {
    VenueRegistry internal registry;
    PayoutAccountFactory internal factory;
    PayoutAccount internal account;
    Inbox internal inbox;
    MockVenue internal venue;
    IERC20 internal usdt;
    MockERC20 internal usdc;
    MockERC20 internal ngn;

    address internal registryOwner = makeAddr("registryOwner");
    address internal seller = makeAddr("seller");
    address internal operator = makeAddr("operator");
    address internal recipient = makeAddr("recipient");
    address internal stranger = makeAddr("stranger");

    uint256 internal constant RATE = 1447;
    uint256 internal constant FLOOR_WAD = 1400e18;
    /// Dollar to dollar: accept no worse than 0.995.
    uint256 internal constant PEG_FLOOR_WAD = 0.995e18;

    function setUp() public {
        registry = new VenueRegistry(registryOwner);
        factory = new PayoutAccountFactory(registry, IX402BatchSettlement(makeAddr("settlement")));
        venue = new MockVenue();
        MockTether tether = new MockTether();
        usdt = IERC20(address(tether));
        usdc = new MockERC20("USD Coin", "USDC", 6);
        ngn = new MockERC20("Naira", "NGN", 6);

        vm.prank(registryOwner);
        registry.setVenue(address(venue), address(venue), true);

        (address accountAddress, address inboxAddress) = factory.create(_config(), bytes32(0));
        account = PayoutAccount(accountAddress);
        inbox = Inbox(inboxAddress);

        tether.mint(address(account), 10e6);
        tether.mint(address(venue), 1_000_000e6);
        usdc.mint(address(account), 10e6);
        ngn.mint(address(venue), 1_000_000_000e6);
    }

    function _config() internal view returns (PayoutAccount.Config memory) {
        PayoutAccount.Route[] memory routes = new PayoutAccount.Route[](2);
        routes[0] = PayoutAccount.Route({tokenIn: usdt, tokenOut: IERC20(address(ngn)), minRateWad: FLOOR_WAD});
        routes[1] = PayoutAccount.Route({tokenIn: IERC20(address(usdc)), tokenOut: usdt, minRateWad: PEG_FLOOR_WAD});
        return PayoutAccount.Config({
            owner: seller,
            operator: operator,
            recipient: recipient,
            payoutToken: IERC20(address(ngn)),
            bridgeToken: usdt,
            routes: routes
        });
    }

    function _fill(uint256 amountIn, uint256 amountOut) internal view returns (VenueSwap.Call memory) {
        return VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(MockVenue.fill, (usdt, amountIn, IERC20(address(ngn)), amountOut))
        });
    }

    // ---------------------------------------------------------------- initialize

    function test_initialize_setsConfig() public view {
        assertEq(account.owner(), seller);
        assertEq(account.operator(), operator);
        assertEq(account.recipient(), recipient);
        assertEq(address(account.payoutToken()), address(ngn));
        assertEq(address(account.bridgeToken()), address(usdt));
        assertEq(account.minRateWad(usdt, IERC20(address(ngn))), FLOOR_WAD);
        assertEq(account.minRateWad(IERC20(address(usdc)), usdt), PEG_FLOOR_WAD);
        assertEq(address(account.REGISTRY()), address(registry));
        assertEq(address(account.inbox()), address(inbox));
        assertEq(inbox.account(), address(account));
    }

    function test_initialize_revertsSecondTime() public {
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        account.initialize(_config(), inbox);
    }

    function test_implementation_cannotBeInitialized() public {
        PayoutAccount implementation = PayoutAccount(factory.IMPLEMENTATION());

        vm.expectRevert(Initializable.InvalidInitialization.selector);
        implementation.initialize(_config(), inbox);
    }

    function test_initialize_revertsOnZeroOwner() public {
        PayoutAccount.Config memory config = _config();
        config.owner = address(0);

        vm.expectRevert(PayoutAccount.ZeroAddress.selector);
        factory.create(config, bytes32(0));
    }

    function test_initialize_revertsOnZeroRecipient() public {
        PayoutAccount.Config memory config = _config();
        config.recipient = address(0);

        vm.expectRevert(PayoutAccount.ZeroAddress.selector);
        factory.create(config, bytes32(0));
    }

    /// A route with no floor would let the operator key sell the balance for nothing, so it cannot be used.
    function test_payout_revertsWhenNoRouteIsSet() public {
        vm.prank(seller);
        account.setRoute(usdt, IERC20(address(ngn)), 0);

        vm.expectRevert(abi.encodeWithSelector(PayoutAccount.RouteNotSet.selector, address(usdt), address(ngn)));
        vm.prank(operator);
        account.payout(usdt, 10e6, 0, _fill(10e6, 10e6 * RATE));
    }

    function test_payout_revertsForATokenTheOwnerNeverApproved() public {
        VenueSwap.Call memory call = VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(MockVenue.fill, (IERC20(address(usdc)), 10e6, IERC20(address(ngn)), 1))
        });

        // USDC has a route to the bridge token only. Selling it straight to naira was never approved.
        vm.expectRevert(abi.encodeWithSelector(PayoutAccount.RouteNotSet.selector, address(usdc), address(ngn)));
        vm.prank(operator);
        account.payout(IERC20(address(usdc)), 10e6, 0, call);
    }

    // -------------------------------------------------------------------- payout

    function test_payout_convertsAndForwardsToRecipient() public {
        vm.expectEmit(true, true, true, true, address(account));
        emit PayoutAccount.PaidOut(address(usdt), 10e6, address(ngn), 14_470e6, recipient);

        vm.prank(operator);
        (uint256 spent, uint256 received) = account.payout(usdt, 10e6, 14_000e6, _fill(10e6, 10e6 * RATE));

        assertEq(spent, 10e6);
        assertEq(received, 14_470e6);
        assertEq(ngn.balanceOf(recipient), 14_470e6);
        assertEq(ngn.balanceOf(address(account)), 0);
        assertEq(usdt.balanceOf(address(account)), 0);
    }

    /// The caller sets no minimum of their own, so only the owner's floor stands between the venue and the funds.
    function test_payout_revertsBelowRateFloor() public {
        vm.expectRevert(abi.encodeWithSelector(PayoutAccount.RateBelowFloor.selector, 13_000e6, 10e6, FLOOR_WAD));
        vm.prank(operator);
        account.payout(usdt, 10e6, 0, _fill(10e6, 13_000e6));

        assertEq(usdt.balanceOf(address(account)), 10e6);
        assertEq(ngn.balanceOf(recipient), 0);
    }

    /// The floor is a rate on what was actually spent, so a partial fill at a fair rate passes
    /// and the unspent input stays in the account.
    function test_payout_leavesUnspentInputInAccount() public {
        vm.prank(operator);
        (uint256 spent, uint256 received) = account.payout(usdt, 10e6, 0, _fill(4e6, 4e6 * RATE));

        assertEq(spent, 4e6);
        assertEq(received, 4e6 * RATE);
        assertEq(usdt.balanceOf(address(account)), 6e6);
        assertEq(ngn.balanceOf(recipient), 4e6 * RATE);
    }

    /// The operator sets no minimum and routes an order that pays nothing back, which is what a stolen
    /// operator key would do with a maker order of its own. The owner's floor is what refuses it.
    function test_payout_revertsWhenVenueReturnsNothing_andCallerSetsNoMinimum() public {
        vm.expectRevert(abi.encodeWithSelector(PayoutAccount.RateBelowFloor.selector, 0, 10e6, FLOOR_WAD));
        vm.prank(operator);
        account.payout(usdt, 10e6, 0, _fill(10e6, 0));

        assertEq(usdt.balanceOf(address(account)), 10e6);
    }

    function test_payout_revertsForStranger() public {
        vm.expectRevert(PayoutAccount.NotOperator.selector);
        vm.prank(stranger);
        account.payout(usdt, 10e6, 0, _fill(10e6, 10e6 * RATE));
    }

    function test_payout_allowedForOwnerAndOperator() public {
        vm.prank(seller);
        account.payout(usdt, 5e6, 0, _fill(5e6, 5e6 * RATE));
        vm.prank(operator);
        account.payout(usdt, 5e6, 0, _fill(5e6, 5e6 * RATE));

        assertEq(ngn.balanceOf(recipient), 10e6 * RATE);
    }

    function test_payout_revertsWhenVenueNotAllowed() public {
        MockVenue rogue = new MockVenue();
        VenueSwap.Call memory call = VenueSwap.Call({
            target: address(rogue),
            spender: address(rogue),
            data: abi.encodeCall(MockVenue.fill, (usdt, 10e6, IERC20(address(ngn)), 0))
        });

        vm.expectRevert(abi.encodeWithSelector(VenueSwap.VenueNotAllowed.selector, address(rogue), address(rogue)));
        vm.prank(operator);
        account.payout(usdt, 10e6, 0, call);
    }

    /// A router lets its calldata send the proceeds anywhere. Sent anywhere but here, they do not count.
    function test_payout_proceedsSentElsewhereFailTheFloor() public {
        VenueSwap.Call memory call = VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(MockVenue.fillTo, (usdt, 10e6, IERC20(address(ngn)), 10e6 * RATE, stranger))
        });

        vm.expectRevert(abi.encodeWithSelector(PayoutAccount.RateBelowFloor.selector, 0, 10e6, FLOOR_WAD));
        vm.prank(operator);
        account.payout(usdt, 10e6, 0, call);

        assertEq(usdt.balanceOf(address(account)), 10e6, "nothing was sold");
        assertEq(ngn.balanceOf(stranger), 0);
    }

    /// A route from a token to itself is meaningless. Even if the owner sets one by mistake it cannot run.
    function test_payout_aRouteFromATokenToItselfCanNeverRun() public {
        vm.prank(seller);
        account.setRoute(IERC20(address(ngn)), IERC20(address(ngn)), 1e18);
        ngn.mint(address(account), 10e6);
        VenueSwap.Call memory call = VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(MockVenue.fill, (IERC20(address(ngn)), 10e6, IERC20(address(ngn)), 10e6))
        });

        vm.expectRevert(VenueSwap.SameToken.selector);
        vm.prank(operator);
        account.payout(IERC20(address(ngn)), 10e6, 0, call);
    }

    /// A floor is in base units, so it has to hold for tokens with other decimals. Rupiah has 2.
    function test_payout_floorIsExactForA2DecimalPayoutToken() public {
        _assertFloorIsExact(2, 18_000, 1.8e18);
    }

    /// The Argentine peso and Brazilian real stablecoins have 18.
    function test_payout_floorIsExactForAn18DecimalPayoutToken() public {
        _assertFloorIsExact(18, 1700, 1700e18 * 1e12);
    }

    /// Pays out 10 dollars at a floor of `rate` local units per dollar: passes at exactly the floor and
    /// reverts one base unit short.
    function _assertFloorIsExact(uint8 decimals, uint256 rate, uint256 floorWad) internal {
        MockERC20 local = new MockERC20("Local", "LCL", decimals);
        local.mint(address(venue), type(uint128).max);
        vm.startPrank(seller);
        account.setPayoutToken(IERC20(address(local)));
        account.setRoute(usdt, IERC20(address(local)), floorWad);
        vm.stopPrank();

        uint256 exact = 10 * rate * 10 ** decimals;
        VenueSwap.Call memory short = VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(MockVenue.fill, (usdt, 10e6, IERC20(address(local)), exact - 1))
        });
        VenueSwap.Call memory atFloor = VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(MockVenue.fill, (usdt, 10e6, IERC20(address(local)), exact))
        });

        vm.startPrank(operator);
        vm.expectRevert(abi.encodeWithSelector(PayoutAccount.RateBelowFloor.selector, exact - 1, 10e6, floorWad));
        account.payout(usdt, 10e6, 0, short);
        account.payout(usdt, 10e6, 0, atFloor);
        vm.stopPrank();

        assertEq(local.balanceOf(recipient), exact);
    }

    // ------------------------------------------------------------------- forward

    function test_forward_sendsOnlyToRecipient() public {
        vm.expectEmit(true, true, false, true, address(account));
        emit PayoutAccount.Forwarded(address(usdt), 3e6, recipient);

        vm.prank(operator);
        account.forward(usdt, 3e6);

        assertEq(usdt.balanceOf(recipient), 3e6);
        assertEq(usdt.balanceOf(address(account)), 7e6);
    }

    function test_forward_revertsForStranger() public {
        vm.expectRevert(PayoutAccount.NotOperator.selector);
        vm.prank(stranger);
        account.forward(usdt, 3e6);
    }

    // ------------------------------------------------------------------- setters

    function test_setters_revertForNonOwner() public {
        vm.startPrank(operator);

        vm.expectRevert(PayoutAccount.NotOwner.selector);
        account.setOperator(stranger);
        vm.expectRevert(PayoutAccount.NotOwner.selector);
        account.setRecipient(stranger);
        vm.expectRevert(PayoutAccount.NotOwner.selector);
        account.setPayoutToken(usdt);
        vm.expectRevert(PayoutAccount.NotOwner.selector);
        account.setRoute(usdt, IERC20(address(ngn)), 1);
        vm.expectRevert(PayoutAccount.NotOwner.selector);
        account.setBridgeToken(usdt);
        vm.expectRevert(PayoutAccount.NotOwner.selector);
        account.transferOwnership(stranger);

        vm.stopPrank();
    }

    function test_setters_updateAndEmit() public {
        address newOperator = makeAddr("newOperator");
        address newRecipient = makeAddr("newRecipient");
        vm.startPrank(seller);

        vm.expectEmit(true, false, false, false, address(account));
        emit PayoutAccount.OperatorSet(newOperator);
        account.setOperator(newOperator);
        assertEq(account.operator(), newOperator);

        vm.expectEmit(true, false, false, false, address(account));
        emit PayoutAccount.RecipientSet(newRecipient);
        account.setRecipient(newRecipient);
        assertEq(account.recipient(), newRecipient);

        vm.expectEmit(true, false, false, false, address(account));
        emit PayoutAccount.PayoutTokenSet(address(usdt));
        account.setPayoutToken(usdt);
        assertEq(address(account.payoutToken()), address(usdt));

        vm.expectEmit(true, true, false, true, address(account));
        emit PayoutAccount.RouteSet(address(usdt), address(ngn), 1500e18);
        account.setRoute(usdt, IERC20(address(ngn)), 1500e18);
        assertEq(account.minRateWad(usdt, IERC20(address(ngn))), 1500e18);

        vm.expectEmit(true, false, false, false, address(account));
        emit PayoutAccount.BridgeTokenSet(address(usdc));
        account.setBridgeToken(IERC20(address(usdc)));
        assertEq(address(account.bridgeToken()), address(usdc));

        vm.stopPrank();
    }

    // ----------------------------------------------------------------- ownership

    /// Handing over an account takes two steps, so a mistyped address cannot take it.
    function test_transferOwnership_takesEffectOnlyWhenAccepted() public {
        address newOwner = makeAddr("newOwner");

        vm.expectEmit(true, true, false, false, address(account));
        emit PayoutAccount.OwnershipTransferStarted(seller, newOwner);
        vm.prank(seller);
        account.transferOwnership(newOwner);
        assertEq(account.owner(), seller, "still the old owner until accepted");
        assertEq(account.pendingOwner(), newOwner);

        vm.expectRevert(PayoutAccount.NotPendingOwner.selector);
        vm.prank(stranger);
        account.acceptOwnership();

        vm.expectEmit(true, true, false, false, address(account));
        emit PayoutAccount.OwnershipTransferred(seller, newOwner);
        vm.prank(newOwner);
        account.acceptOwnership();
        assertEq(account.owner(), newOwner);
        assertEq(account.pendingOwner(), address(0));
    }

    // ------------------------------------------------------------------ exchange

    function _toBridge(uint256 amountIn, uint256 amountOut) internal view returns (VenueSwap.Call memory) {
        return VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(MockVenue.fill, (IERC20(address(usdc)), amountIn, usdt, amountOut))
        });
    }

    /// A buyer paid in USDC. It is swapped to the bridge token and stays in the account, ready to pay out.
    function test_exchange_swapsIntoTheBridgeTokenAndKeepsIt() public {
        vm.expectEmit(true, true, false, true, address(account));
        emit PayoutAccount.Exchanged(address(usdc), 10e6, address(usdt), 9.99e6);

        vm.prank(operator);
        (uint256 spent, uint256 received) = account.exchange(IERC20(address(usdc)), 10e6, 0, _toBridge(10e6, 9.99e6));

        assertEq(spent, 10e6);
        assertEq(received, 9.99e6);
        assertEq(usdc.balanceOf(address(account)), 0);
        assertEq(usdt.balanceOf(address(account)), 10e6 + 9.99e6, "proceeds stay in the account");
        assertEq(usdt.balanceOf(recipient), 0);
    }

    function test_exchange_revertsBelowTheRouteFloor() public {
        vm.expectRevert(abi.encodeWithSelector(PayoutAccount.RateBelowFloor.selector, 9.9e6, 10e6, PEG_FLOOR_WAD));
        vm.prank(operator);
        account.exchange(IERC20(address(usdc)), 10e6, 0, _toBridge(10e6, 9.9e6));

        assertEq(usdc.balanceOf(address(account)), 10e6);
    }

    function test_exchange_revertsWhenNoBridgeTokenIsSet() public {
        vm.prank(seller);
        account.setBridgeToken(IERC20(address(0)));

        vm.expectRevert(PayoutAccount.BridgeNotSet.selector);
        vm.prank(operator);
        account.exchange(IERC20(address(usdc)), 10e6, 0, _toBridge(10e6, 9.99e6));
    }

    function test_exchange_revertsWithoutARouteIntoTheBridge() public {
        MockERC20 other = new MockERC20("Other", "OTH", 6);
        other.mint(address(account), 10e6);
        VenueSwap.Call memory call = VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(MockVenue.fill, (IERC20(address(other)), 10e6, usdt, 10e6))
        });

        vm.expectRevert(abi.encodeWithSelector(PayoutAccount.RouteNotSet.selector, address(other), address(usdt)));
        vm.prank(operator);
        account.exchange(IERC20(address(other)), 10e6, 0, call);
    }

    /// With a route set in both directions, the operator still cannot walk value back out of the bridge
    /// token: `payout` is the only way to sell it, and `payout` sends everything it buys to the recipient.
    function test_bridgeToken_canOnlyLeaveTowardsTheRecipient() public {
        vm.startPrank(seller);
        account.setRoute(usdt, IERC20(address(usdc)), PEG_FLOOR_WAD);
        account.setPayoutToken(IERC20(address(usdc)));
        vm.stopPrank();
        usdc.mint(address(venue), 100e6);
        VenueSwap.Call memory back = VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(MockVenue.fill, (usdt, 10e6, IERC20(address(usdc)), 10e6))
        });

        vm.prank(operator);
        account.payout(usdt, 10e6, 0, back);

        assertEq(usdc.balanceOf(recipient), 10e6, "what was bought left the account for the recipient");
        assertEq(usdc.balanceOf(address(account)), 10e6, "and the account kept only what it already had");
    }

    /// Exchanges only ever run into the bridge token and never out of it, so funds cannot be cycled
    /// back and forth at the floor to bleed the account.
    function test_exchange_cannotStartFromTheBridgeToken() public {
        // Even with a route set out of the bridge token, exchange refuses to sell it.
        vm.prank(seller);
        account.setRoute(usdt, IERC20(address(usdc)), PEG_FLOOR_WAD);
        VenueSwap.Call memory call = VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(MockVenue.fill, (usdt, 10e6, IERC20(address(usdc)), 10e6))
        });

        vm.expectRevert(VenueSwap.SameToken.selector);
        vm.prank(operator);
        account.exchange(usdt, 10e6, 0, call);
    }

    function test_exchange_revertsForStranger() public {
        vm.expectRevert(PayoutAccount.NotOperator.selector);
        vm.prank(stranger);
        account.exchange(IERC20(address(usdc)), 10e6, 0, _toBridge(10e6, 9.99e6));
    }

    /// The two steps together: USDC in, bridge token, then naira to the seller.
    function test_exchangeThenPayout_turnsUsdcIntoNairaForTheRecipient() public {
        vm.startPrank(operator);
        account.exchange(IERC20(address(usdc)), 10e6, 0, _toBridge(10e6, 9.99e6));
        account.payout(usdt, 19.99e6, 0, _fill(19.99e6, 19.99e6 * RATE));
        vm.stopPrank();

        assertEq(ngn.balanceOf(recipient), 19.99e6 * RATE);
        assertEq(usdt.balanceOf(address(account)), 0);
        assertEq(usdc.balanceOf(address(account)), 0);
    }

    function test_setRecipient_revertsOnZero() public {
        vm.expectRevert(PayoutAccount.ZeroAddress.selector);
        vm.prank(seller);
        account.setRecipient(address(0));
    }

    function test_payout_goesToUpdatedRecipient() public {
        address newRecipient = makeAddr("newRecipient");
        vm.prank(seller);
        account.setRecipient(newRecipient);

        vm.prank(operator);
        account.payout(usdt, 10e6, 0, _fill(10e6, 10e6 * RATE));

        assertEq(ngn.balanceOf(newRecipient), 10e6 * RATE);
        assertEq(ngn.balanceOf(recipient), 0);
    }
}
