// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

import {IDepositCollector} from "./interfaces/IDepositCollector.sol";
import {IX402BatchSettlement} from "./interfaces/IX402BatchSettlement.sol";

/// @title WalletDepositCollector
/// @notice Funds an x402 batch-settlement channel from the funder's own transaction.
///
/// @dev The reference collectors (ERC-3009, Permit2) pull funds with a signature that a facilitator submits.
///      A signature never passes through the signer's wallet contract, so a smart wallet's spend cap,
///      allowlist and expiry do not apply to it, and the transaction is attributed to the facilitator.
///
///      With this collector the funder calls `deposit` directly. The call is an ordinary transaction from
///      the wallet, so wallet policy is enforced onchain and the transaction can carry an attribution tag.
///
///      `x402BatchSettlement.deposit` can be called by anyone with any collector. `collect` therefore only
///      moves tokens for a deposit that was started through `deposit` in the same transaction, and only
///      from the account that started it. Without that binding, a caller could open a channel they control
///      and pull tokens that someone else had approved to this contract.
contract WalletDepositCollector is IDepositCollector, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    /// @notice The `x402BatchSettlement` deployment this collector serves.
    IX402BatchSettlement public immutable SETTLEMENT;

    /// @dev Who is paying for the deposit in progress. Zero when none.
    address private transient _funder;
    /// @dev Commitment to the deposit in progress. Zero when none or once collected.
    bytes32 private transient _expected;

    /// @notice Emitted when a channel is funded through this collector.
    event Funded(
        bytes32 indexed channelId, address indexed funder, address indexed payer, address token, uint256 amount
    );

    /// @notice `collect` was called by an address other than the settlement contract.
    error OnlySettlement();
    /// @notice `collect` was called outside a `deposit` on this contract.
    error NoDepositInProgress();
    /// @notice The settlement contract asked for a different deposit than the one in progress.
    error DepositMismatch();
    /// @notice A required address was zero.
    error ZeroAddress();

    /// @param settlement The `x402BatchSettlement` deployment to fund channels on.
    constructor(
        IX402BatchSettlement settlement
    ) {
        if (address(settlement) == address(0)) revert ZeroAddress();
        SETTLEMENT = settlement;
    }

    /// @notice Deposits `amount` of the channel's token from the caller into the channel.
    /// @dev The caller must have approved this contract for `amount`. The caller need not be the channel's
    ///      payer: refunds and withdrawals always return to `config.payer`, as the settlement contract defines.
    /// @param config The channel to fund. A channel is created by its first deposit.
    /// @param amount The exact amount to deposit.
    /// @return channelId The channel's identifier.
    function deposit(
        IX402BatchSettlement.ChannelConfig calldata config,
        uint128 amount
    ) external nonReentrant returns (bytes32 channelId) {
        channelId = SETTLEMENT.getChannelId(config);

        _funder = msg.sender;
        _expected = _commit(config.payer, config.token, amount, channelId);

        SETTLEMENT.deposit(config, amount, address(this), "");

        _funder = address(0);
        emit Funded(channelId, msg.sender, config.payer, config.token, amount);
    }

    /// @inheritdoc IDepositCollector
    /// @dev Called by the settlement contract from inside `deposit`. Transfers from the funder recorded there.
    function collect(address payer, address token, uint256 amount, bytes32 channelId, bytes calldata) external {
        if (msg.sender != address(SETTLEMENT)) revert OnlySettlement();

        bytes32 expected = _expected;
        if (expected == bytes32(0)) revert NoDepositInProgress();
        if (expected != _commit(payer, token, amount, channelId)) revert DepositMismatch();
        _expected = bytes32(0);

        IERC20(token).safeTransferFrom(_funder, msg.sender, amount);
    }

    function _commit(address payer, address token, uint256 amount, bytes32 channelId) private pure returns (bytes32) {
        return keccak256(abi.encode(payer, token, amount, channelId));
    }
}
