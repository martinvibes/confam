// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";

import {CeloAddresses} from "../src/CeloAddresses.sol";
import {PayoutAccountFactory} from "../src/PayoutAccountFactory.sol";
import {VenueRegistry} from "../src/VenueRegistry.sol";
import {WalletDepositCollector} from "../src/WalletDepositCollector.sol";
import {IX402BatchSettlement} from "../src/interfaces/IX402BatchSettlement.sol";

/// @title Deploy
/// @notice Deploys Confam's settlement contracts to Celo mainnet and allowlists Textile FX and Uniswap v3.
/// @dev Simulate:  forge script script/Deploy.s.sol --rpc-url $CELO_RPC_URL
///      Broadcast: add --broadcast and a signer (for example --account <keystore name>).
///      Set REGISTRY_OWNER to hand the venue allowlist to another account; that account must then call
///      `acceptOwnership` on the registry.
contract Deploy is Script {
    function run()
        external
        returns (VenueRegistry registry, PayoutAccountFactory factory, WalletDepositCollector collector)
    {
        address registryOwner = vm.envOr("REGISTRY_OWNER", address(0));

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();

        registry = new VenueRegistry(deployer);
        registry.setVenue(CeloAddresses.TEXTILE_REACTOR, CeloAddresses.TEXTILE_REACTOR, true);
        registry.setVenue(CeloAddresses.TEXTILE_VAULT_EXECUTOR, CeloAddresses.TEXTILE_VAULT_EXECUTOR, true);
        registry.setVenue(CeloAddresses.UNISWAP_ROUTER, CeloAddresses.UNISWAP_ROUTER, true);

        factory = new PayoutAccountFactory(registry, IX402BatchSettlement(CeloAddresses.SETTLEMENT));
        collector = new WalletDepositCollector(IX402BatchSettlement(CeloAddresses.SETTLEMENT));

        if (registryOwner != address(0) && registryOwner != deployer) {
            registry.transferOwnership(registryOwner);
        }
        vm.stopBroadcast();

        console2.log("VenueRegistry          ", address(registry));
        console2.log("PayoutAccountFactory   ", address(factory));
        console2.log("PayoutAccount (impl)   ", factory.IMPLEMENTATION());
        console2.log("Inbox (impl)           ", factory.INBOX_IMPLEMENTATION());
        console2.log("WalletDepositCollector ", address(collector));
    }
}
