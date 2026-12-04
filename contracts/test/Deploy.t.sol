// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";

import {Deploy} from "../script/Deploy.s.sol";
import {CeloAddresses} from "../src/CeloAddresses.sol";
import {PayoutAccount} from "../src/PayoutAccount.sol";
import {PayoutAccountFactory} from "../src/PayoutAccountFactory.sol";
import {VenueRegistry} from "../src/VenueRegistry.sol";
import {WalletDepositCollector} from "../src/WalletDepositCollector.sol";

contract DeployTest is Test {
    function test_deploy_wiresContractsAndAllowlistsTextile() public {
        (VenueRegistry registry, PayoutAccountFactory factory, WalletDepositCollector collector) = new Deploy().run();

        assertTrue(registry.isVenue(CeloAddresses.TEXTILE_REACTOR, CeloAddresses.TEXTILE_REACTOR));
        assertTrue(registry.isVenue(CeloAddresses.TEXTILE_VAULT_EXECUTOR, CeloAddresses.TEXTILE_VAULT_EXECUTOR));
        assertTrue(registry.isVenue(CeloAddresses.UNISWAP_ROUTER, CeloAddresses.UNISWAP_ROUTER));
        // A venue is a pair: the reactor may not pull funds on a call to the executor, or the reverse.
        assertFalse(registry.isVenue(CeloAddresses.TEXTILE_REACTOR, CeloAddresses.TEXTILE_VAULT_EXECUTOR));

        assertEq(address(PayoutAccount(factory.IMPLEMENTATION()).REGISTRY()), address(registry));
        assertEq(address(PayoutAccount(factory.IMPLEMENTATION()).SETTLEMENT()), CeloAddresses.SETTLEMENT);
        assertEq(address(collector.SETTLEMENT()), CeloAddresses.SETTLEMENT);
    }
}
