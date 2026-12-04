// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title VenueRegistry
/// @notice Allowlist of swap venues that Confam contracts may call with caller-supplied calldata.
/// @dev A venue is a `(target, spender)` pair: the contract that is called and the address approved to pull
///      the input token. They are often the same address, but an RFQ venue can name a different spender
///      per quote, so the pair is what is allowed.
contract VenueRegistry is Ownable2Step {
    mapping(address target => mapping(address spender => bool allowed)) private _venues;

    /// @notice Ownership cannot be given up: every payout account relies on this list being maintained.
    error RenounceDisabled();

    /// @notice Emitted when a venue is allowed or removed.
    event VenueSet(address indexed target, address indexed spender, bool allowed);

    /// @param initialOwner The account that manages the allowlist.
    constructor(
        address initialOwner
    ) Ownable(initialOwner) {}

    /// @notice Allows or removes a venue.
    /// @param target The contract that swap calldata is sent to.
    /// @param spender The address approved to pull the input token during the call.
    /// @param allowed Whether the pair may be used.
    function setVenue(address target, address spender, bool allowed) external onlyOwner {
        _venues[target][spender] = allowed;
        emit VenueSet(target, spender, allowed);
    }

    /// @notice Disabled. An ownerless registry could never add a venue or remove a compromised one.
    function renounceOwnership() public pure override {
        revert RenounceDisabled();
    }

    /// @notice Whether `(target, spender)` is an allowed venue.
    function isVenue(address target, address spender) external view returns (bool) {
        return _venues[target][spender];
    }
}
