// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {VenueRegistry} from "../src/VenueRegistry.sol";
import {VenueSwap} from "../src/libraries/VenueSwap.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockTether} from "./mocks/MockTether.sol";
import {MockVenue} from "./mocks/MockVenue.sol";
import {VenueSwapHarness} from "./mocks/VenueSwapHarness.sol";

contract VenueSwapTest is Test {
    VenueRegistry internal registry;
    VenueSwapHarness internal harness;
    MockVenue internal venue;
    MockERC20 internal usd;
    MockERC20 internal ngn;

    address internal owner = makeAddr("owner");
    address internal attacker = makeAddr("attacker");

    uint256 internal constant START = 100e6;
    uint256 internal constant RATE = 1447;

    function setUp() public {
        registry = new VenueRegistry(owner);
        harness = new VenueSwapHarness(registry);
        venue = new MockVenue();
        usd = new MockERC20("Dollar", "USD", 6);
        ngn = new MockERC20("Naira", "NGN", 6);

        vm.prank(owner);
        registry.setVenue(address(venue), address(venue), true);

        usd.mint(address(harness), START);
        ngn.mint(address(venue), 1_000_000_000e6);
    }

    function _fill(IERC20 tokenIn, uint256 amountIn, uint256 amountOut) internal view returns (VenueSwap.Call memory) {
        return VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(MockVenue.fill, (tokenIn, amountIn, IERC20(address(ngn)), amountOut))
        });
    }

    function test_swap_happyPath_returnsDeltas() public {
        (uint256 spent, uint256 received) = harness.swap(usd, ngn, 10e6, 14_000e6, _fill(usd, 10e6, 10e6 * RATE));

        assertEq(spent, 10e6);
        assertEq(received, 14_470e6);
        assertEq(usd.balanceOf(address(harness)), START - 10e6);
        assertEq(ngn.balanceOf(address(harness)), 14_470e6);
    }

    function test_swap_revertsWhenVenueNotAllowed() public {
        MockVenue rogue = new MockVenue();
        VenueSwap.Call memory call = VenueSwap.Call({
            target: address(rogue),
            spender: address(rogue),
            data: abi.encodeCall(MockVenue.fill, (usd, 10e6, ngn, 1))
        });

        vm.expectRevert(abi.encodeWithSelector(VenueSwap.VenueNotAllowed.selector, address(rogue), address(rogue)));
        harness.swap(usd, ngn, 10e6, 0, call);
    }

    /// A caller names the token itself as the venue and tries to plant an approval for later.
    function test_swap_revertsWhenTargetIsTokenIn() public {
        VenueSwap.Call memory call = VenueSwap.Call({
            target: address(usd),
            spender: attacker,
            data: abi.encodeCall(IERC20.approve, (attacker, type(uint256).max))
        });

        vm.expectRevert(abi.encodeWithSelector(VenueSwap.VenueNotAllowed.selector, address(usd), attacker));
        harness.swap(usd, ngn, 10e6, 0, call);

        assertEq(usd.allowance(address(harness), attacker), 0);
    }

    /// The venue takes the whole allowance and pays back less than the caller's minimum.
    function test_swap_revertsWhenReceivedBelowMinOut() public {
        vm.expectRevert(abi.encodeWithSelector(VenueSwap.ReceivedTooLittle.selector, 1e6, 14_000e6));
        harness.swap(usd, ngn, 10e6, 14_000e6, _fill(usd, 10e6, 1e6));

        assertEq(usd.balanceOf(address(harness)), START, "input must be untouched after revert");
    }

    function test_swap_revertsWhenSpentExceedsMaxIn() public {
        VenueSwap.Call memory call = VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(MockVenue.fillAndSeize, (usd, 10e6, 5e6, ngn, 15e6 * RATE))
        });

        vm.expectRevert(abi.encodeWithSelector(VenueSwap.SpentTooMuch.selector, 15e6, 10e6));
        harness.swap(usd, ngn, 10e6, 0, call);
    }

    function test_swap_resetsAllowanceToZero() public {
        // The venue pulls 4 of an allowed 10; the unused 6 must not stay approved.
        (uint256 spent,) = harness.swap(usd, ngn, 10e6, 0, _fill(usd, 4e6, 4e6 * RATE));

        assertEq(spent, 4e6);
        assertEq(usd.allowance(address(harness), address(venue)), 0);
    }

    /// USD₮ returns no value and rejects a non-zero to non-zero approval.
    function test_swap_worksWithTetherLikeToken_twiceInARow() public {
        MockTether usdt = new MockTether();
        usdt.mint(address(harness), START);
        IERC20 tokenIn = IERC20(address(usdt));

        // Partial fills, so a missing reset would leave allowance behind and break the second approve.
        harness.swap(tokenIn, ngn, 10e6, 0, _fill(tokenIn, 4e6, 4e6 * RATE));
        (uint256 spent, uint256 received) = harness.swap(tokenIn, ngn, 10e6, 0, _fill(tokenIn, 6e6, 6e6 * RATE));

        assertEq(spent, 6e6);
        assertEq(received, 6e6 * RATE);
        assertEq(usdt.balanceOf(address(harness)), START - 10e6);
    }

    function test_swap_revertsOnSameToken() public {
        vm.expectRevert(VenueSwap.SameToken.selector);
        harness.swap(usd, usd, 10e6, 0, _fill(usd, 10e6, 0));
    }

    function test_swap_bubblesVenueRevert() public {
        VenueSwap.Call memory call =
            VenueSwap.Call({target: address(venue), spender: address(venue), data: abi.encodeCall(MockVenue.fail, ())});

        vm.expectRevert(
            abi.encodeWithSelector(
                VenueSwap.VenueCallFailed.selector, abi.encodeWithSelector(MockVenue.VenueDown.selector)
            )
        );
        harness.swap(usd, ngn, 10e6, 0, call);
    }
}
