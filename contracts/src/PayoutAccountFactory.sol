// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {Inbox} from "./Inbox.sol";
import {PayoutAccount} from "./PayoutAccount.sol";
import {VenueRegistry} from "./VenueRegistry.sol";
import {IX402BatchSettlement} from "./interfaces/IX402BatchSettlement.sol";

/// @title PayoutAccountFactory
/// @notice Creates a seller's `PayoutAccount` and `Inbox` at addresses that commit to the initial configuration.
/// @dev A seller advertises their inbox address as the `payTo` of their x402 offers, often before either
///      contract exists onchain. Deriving the address from the whole configuration means a third party who
///      creates the account first can only create it exactly as the seller intended.
contract PayoutAccountFactory {
    /// @notice The `PayoutAccount` implementation every account clone delegates to.
    address public immutable IMPLEMENTATION;
    /// @notice The `Inbox` implementation every inbox clone delegates to.
    address public immutable INBOX_IMPLEMENTATION;

    /// @notice Emitted when a seller's account and inbox are created.
    event AccountCreated(
        address indexed account, address indexed owner, address indexed recipient, address inbox, address payoutToken
    );

    /// @param registry The venue allowlist the accounts will use.
    /// @param settlement The x402 batch-settlement contract the sellers' channels live on.
    constructor(VenueRegistry registry, IX402BatchSettlement settlement) {
        IMPLEMENTATION = address(new PayoutAccount(registry, settlement));
        INBOX_IMPLEMENTATION = address(new Inbox());
    }

    /// @notice Creates and initializes a seller's payout account and the inbox that feeds it.
    /// @param config The account's initial configuration.
    /// @param salt Distinguishes several accounts with the same configuration.
    /// @return account The payout account, equal to the first address `predict(config, salt)` returns.
    /// @return inbox The inbox: the `receiver` to name in the seller's payment channels and offers.
    function create(
        PayoutAccount.Config calldata config,
        bytes32 salt
    ) external returns (address account, address inbox) {
        bytes32 cloneSalt = _cloneSalt(config, salt);
        account = Clones.cloneDeterministic(IMPLEMENTATION, cloneSalt);
        inbox = Clones.cloneDeterministic(INBOX_IMPLEMENTATION, cloneSalt);

        Inbox(inbox).initialize(account);
        PayoutAccount(account).initialize(config, Inbox(inbox));
        emit AccountCreated(account, config.owner, config.recipient, inbox, address(config.payoutToken));
    }

    /// @notice The addresses `create(config, salt)` deploys to.
    function predict(
        PayoutAccount.Config calldata config,
        bytes32 salt
    ) external view returns (address account, address inbox) {
        bytes32 cloneSalt = _cloneSalt(config, salt);
        account = Clones.predictDeterministicAddress(IMPLEMENTATION, cloneSalt, address(this));
        inbox = Clones.predictDeterministicAddress(INBOX_IMPLEMENTATION, cloneSalt, address(this));
    }

    function _cloneSalt(PayoutAccount.Config calldata config, bytes32 salt) private pure returns (bytes32) {
        return keccak256(abi.encode(config, salt));
    }
}
