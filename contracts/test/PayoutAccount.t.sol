// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";

import {PayoutAccount} from "../src/PayoutAccount.sol";
import {PayoutAccountFactory} from "../src/PayoutAccountFactory.sol";
import {VenueRegistry} from "../src/VenueRegistry.sol";
import {VenueSwap} from "../src/libraries/VenueSwap.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockTether} from "./mocks/MockTether.sol";
import {MockVenue} from "./mocks/MockVenue.sol";

contract PayoutAccountTest is Test {
    VenueRegistry internal registry;
    PayoutAccountFactory internal factory;
    PayoutAccount internal account;
    MockVenue internal venue;
    IERC20 internal usdt;
    MockERC20 internal ngn;

    address internal registryOwner = makeAddr("registryOwner");
    address internal seller = makeAddr("seller");
    address internal operator = makeAddr("operator");
    address internal recipient = makeAddr("recipient");
    address internal stranger = makeAddr("stranger");

    uint256 internal constant RATE = 1447;
    uint256 internal constant FLOOR_WAD = 1400e18;

    function setUp() public {
        registry = new VenueRegistry(registryOwner);
        factory = new PayoutAccountFactory(registry);
        venue = new MockVenue();
        MockTether tether = new MockTether();
        usdt = IERC20(address(tether));
        ngn = new MockERC20("Naira", "NGN", 6);

        vm.prank(registryOwner);
        registry.setVenue(address(venue), address(venue), true);

        account = PayoutAccount(factory.create(_config(), bytes32(0)));

        tether.mint(address(account), 10e6);
        ngn.mint(address(venue), 1_000_000_000e6);
    }

    function _config() internal view returns (PayoutAccount.Config memory) {
        return PayoutAccount.Config({
            owner: seller,
            operator: operator,
            recipient: recipient,
            payoutToken: IERC20(address(ngn)),
            minRateWad: FLOOR_WAD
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
        assertEq(account.minRateWad(), FLOOR_WAD);
        assertEq(address(account.REGISTRY()), address(registry));
    }

    function test_initialize_revertsSecondTime() public {
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        account.initialize(_config());
    }

    function test_implementation_cannotBeInitialized() public {
        PayoutAccount implementation = PayoutAccount(factory.IMPLEMENTATION());

        vm.expectRevert(Initializable.InvalidInitialization.selector);
        implementation.initialize(_config());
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

    /// A zero floor would let the operator key sell the whole balance for nothing, so it is not a valid setting.
    function test_initialize_revertsOnZeroRateFloor() public {
        PayoutAccount.Config memory config = _config();
        config.minRateWad = 0;

        vm.expectRevert(PayoutAccount.ZeroRateFloor.selector);
        factory.create(config, bytes32(0));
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
        account.setMinRateWad(0);
        vm.expectRevert(PayoutAccount.NotOwner.selector);
        account.transferOwnership(stranger);

        vm.stopPrank();
    }

    function test_setters_updateAndEmit() public {
        address newOperator = makeAddr("newOperator");
        address newRecipient = makeAddr("newRecipient");
        address newOwner = makeAddr("newOwner");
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

        vm.expectEmit(false, false, false, true, address(account));
        emit PayoutAccount.MinRateSet(1500e18);
        account.setMinRateWad(1500e18);
        assertEq(account.minRateWad(), 1500e18);

        vm.expectEmit(true, true, false, false, address(account));
        emit PayoutAccount.OwnershipTransferred(seller, newOwner);
        account.transferOwnership(newOwner);
        assertEq(account.owner(), newOwner);

        vm.stopPrank();
    }

    function test_setMinRateWad_revertsOnZero() public {
        vm.expectRevert(PayoutAccount.ZeroRateFloor.selector);
        vm.prank(seller);
        account.setMinRateWad(0);

        assertEq(account.minRateWad(), FLOOR_WAD);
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
