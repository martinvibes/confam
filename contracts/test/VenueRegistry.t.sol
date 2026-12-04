// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

import {VenueRegistry} from "../src/VenueRegistry.sol";

contract VenueRegistryTest is Test {
    VenueRegistry internal registry;

    address internal owner = makeAddr("owner");
    address internal stranger = makeAddr("stranger");
    address internal target = makeAddr("target");
    address internal spender = makeAddr("spender");

    event VenueSet(address indexed target, address indexed spender, bool allowed);

    function setUp() public {
        registry = new VenueRegistry(owner);
    }

    function test_setVenue_onlyOwner() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        registry.setVenue(target, spender, true);
    }

    /// Giving up ownership would freeze the venue list for every account that uses it.
    function test_renounceOwnership_isDisabled() public {
        vm.expectRevert(VenueRegistry.RenounceDisabled.selector);
        vm.prank(owner);
        registry.renounceOwnership();

        assertEq(registry.owner(), owner);
    }

    function test_setVenue_emitsAndStores() public {
        assertFalse(registry.isVenue(target, spender));

        vm.expectEmit(true, true, false, true, address(registry));
        emit VenueSet(target, spender, true);
        vm.prank(owner);
        registry.setVenue(target, spender, true);

        assertTrue(registry.isVenue(target, spender));
        // The pair is what is allowed, not the target alone.
        assertFalse(registry.isVenue(target, stranger));

        vm.prank(owner);
        registry.setVenue(target, spender, false);
        assertFalse(registry.isVenue(target, spender));
    }
}
