// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {PayoutAccount} from "./PayoutAccount.sol";
import {VenueRegistry} from "./VenueRegistry.sol";

/// @title PayoutAccountFactory
/// @notice Creates `PayoutAccount` clones at addresses that commit to their initial configuration.
/// @dev A seller advertises their account address as the `payTo` of their x402 offers, often before the
///      account exists onchain. Deriving the address from the whole configuration means a third party who
///      creates the account first can only create it exactly as the seller intended.
contract PayoutAccountFactory {
    /// @notice The `PayoutAccount` implementation every clone delegates to.
    address public immutable IMPLEMENTATION;

    /// @notice Emitted when an account is created.
    event AccountCreated(
        address indexed account, address indexed owner, address indexed recipient, address payoutToken
    );

    /// @param registry The venue allowlist the accounts will use.
    constructor(
        VenueRegistry registry
    ) {
        IMPLEMENTATION = address(new PayoutAccount(registry));
    }

    /// @notice Creates and initializes an account.
    /// @param config The account's initial configuration.
    /// @param salt Distinguishes several accounts with the same configuration.
    /// @return account The new account's address, equal to `predict(config, salt)`.
    function create(PayoutAccount.Config calldata config, bytes32 salt) external returns (address account) {
        account = Clones.cloneDeterministic(IMPLEMENTATION, _cloneSalt(config, salt));
        PayoutAccount(account).initialize(config);
        emit AccountCreated(account, config.owner, config.recipient, address(config.payoutToken));
    }

    /// @notice The address `create(config, salt)` deploys to.
    function predict(PayoutAccount.Config calldata config, bytes32 salt) external view returns (address) {
        return Clones.predictDeterministicAddress(IMPLEMENTATION, _cloneSalt(config, salt), address(this));
    }

    function _cloneSalt(PayoutAccount.Config calldata config, bytes32 salt) private pure returns (bytes32) {
        return keccak256(abi.encode(config, salt));
    }
}
