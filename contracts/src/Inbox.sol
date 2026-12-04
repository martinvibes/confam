// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";

/// @title Inbox
/// @notice Where a seller's earnings arrive. It is the `receiver` of the seller's payment channels and the
///         `payTo` of their offers, and it hands what it holds to the seller's `PayoutAccount` on request.
///
/// @dev Earnings do not arrive at the `PayoutAccount` itself, for a specific reason. `PayoutAccount` judges a
///      swap by how its own balances change during the venue call. Anyone can push a seller's claimed earnings
///      to their receiver at any moment (`x402BatchSettlement.settle` is permissionless), including from
///      inside a venue call, by way of a token whose transfer function runs code. If earnings landed in the
///      account, a holder of the operator key could make the seller's own incoming money look like swap
///      proceeds and keep what was sold.
///
///      With an inbox, an inflow in the middle of a swap lands here and changes nothing the swap measures.
///      Funds reach the account only through `PayoutAccount.collect`, which shares the account's reentrancy
///      lock with its swaps and so cannot run during one.
contract Inbox is Initializable {
    using SafeERC20 for IERC20;

    /// @notice The `PayoutAccount` this inbox feeds. The only caller allowed to empty it.
    address public account;

    /// @notice Emitted when the inbox's balance of a token is moved to the account.
    event Swept(address indexed token, uint256 amount);

    /// @notice The caller is not this inbox's account.
    error NotAccount();
    /// @notice A required address was zero.
    error ZeroAddress();

    constructor() {
        _disableInitializers();
    }

    /// @notice Binds the inbox to its account. Callable once, by the factory in the creating transaction.
    function initialize(
        address account_
    ) external initializer {
        if (account_ == address(0)) revert ZeroAddress();
        account = account_;
    }

    /// @notice Moves the inbox's whole balance of `token` to the account.
    /// @return amount The amount moved.
    function sweep(
        IERC20 token
    ) external returns (uint256 amount) {
        if (msg.sender != account) revert NotAccount();
        amount = token.balanceOf(address(this));
        if (amount != 0) token.safeTransfer(msg.sender, amount);
        emit Swept(address(token), amount);
    }
}
