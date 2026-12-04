// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title IX402BatchSettlement
/// @notice The subset of the x402 `batch-settlement` reference contract that Confam calls.
/// @dev Mirrors `x402BatchSettlement` (Coinbase) as deployed at the canonical CREATE2 address
///      `0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003`. Struct layouts must stay ABI-identical to the reference.
interface IX402BatchSettlement {
    /// @notice Immutable channel parameters; hashed to form `channelId`.
    struct ChannelConfig {
        address payer;
        address payerAuthorizer;
        address receiver;
        address receiverAuthorizer;
        address token;
        uint40 withdrawDelay;
        bytes32 salt;
    }

    /// @notice Payer-signed authorization data.
    struct Voucher {
        ChannelConfig channel;
        uint128 maxClaimableAmount;
    }

    /// @notice One signed voucher plus the cumulative amount the receiver side is claiming.
    struct VoucherClaim {
        Voucher voucher;
        bytes signature;
        uint128 totalClaimed;
    }

    /// @notice Deposits tokens into a channel using a pluggable collector.
    function deposit(
        ChannelConfig calldata config,
        uint128 amount,
        address collector,
        bytes calldata collectorData
    ) external;

    /// @notice Applies a batch of voucher claims. Caller must be the receiver or receiver authorizer of every row.
    function claim(
        VoucherClaim[] calldata voucherClaims
    ) external;

    /// @notice Transfers claimed-but-unsettled tokens to `receiver`. Permissionless.
    function settle(address receiver, address token) external;

    /// @notice Cooperative refund of unclaimed escrow to the payer. Receiver side only.
    function refund(ChannelConfig calldata config, uint128 amount) external;

    /// @notice Starts the payer-side timed withdrawal of unclaimed escrow.
    function initiateWithdraw(ChannelConfig calldata config, uint128 amount) external;

    /// @notice Completes a timed withdrawal after the channel's `withdrawDelay`.
    function finalizeWithdraw(
        ChannelConfig calldata config
    ) external;

    /// @notice The chain- and deployment-bound identifier of a channel.
    function getChannelId(
        ChannelConfig calldata config
    ) external view returns (bytes32);

    /// @notice EIP-712 digest the payer side signs to authorize claims up to `maxClaimableAmount`.
    function getVoucherDigest(bytes32 channelId, uint128 maxClaimableAmount) external view returns (bytes32);

    /// @notice Escrowed balance and cumulative claimed amount for a channel.
    function channels(
        bytes32 channelId
    ) external view returns (uint128 balance, uint128 totalClaimed);

    /// @notice Cumulative claimed and settled amounts for a `(receiver, token)` pair.
    function receivers(
        address receiver,
        address token
    ) external view returns (uint128 totalClaimed, uint128 totalSettled);
}
