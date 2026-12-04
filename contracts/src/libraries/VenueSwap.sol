// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {VenueRegistry} from "../VenueRegistry.sol";

/// @title VenueSwap
/// @notice Executes a token swap through an external venue using calldata supplied by an untrusted caller.
/// @dev The calldata usually comes from an offchain quote (for example a Textile FX firm quote, where the
///      calling contract is the taker). Nothing in it is trusted. Safety comes from three things:
///        1. the `(target, spender)` pair must be allowlisted, so the call cannot be aimed at a token or at
///           any contract that would do something other than swap;
///        2. the spender is approved for exactly `maxIn` and the approval is cleared afterwards;
///        3. the result is measured as balance changes of the calling contract: no more than `maxIn` may
///           leave and no less than `minOut` may arrive, or the call reverts.
///      These checks bound a single call's loss to `maxIn` less the value of `minOut`. They say nothing
///      about whether the rate is a fair one. A caller that passes a low `minOut` must enforce its own
///      rate floor on the returned amounts, as `PayoutAccount` does.
///      The calling contract should hold a reentrancy guard around any function that uses this library.
library VenueSwap {
    using SafeERC20 for IERC20;

    /// @notice An external call that performs a swap.
    /// @param target The venue contract to call.
    /// @param spender The address approved to pull the input token.
    /// @param data The calldata to send to `target`.
    struct Call {
        address target;
        address spender;
        bytes data;
    }

    /// @notice The `(target, spender)` pair is not in the registry.
    error VenueNotAllowed(address target, address spender);
    /// @notice The venue call reverted; `returndata` is the venue's revert data.
    error VenueCallFailed(bytes returndata);
    /// @notice Input and output tokens are the same.
    error SameToken();
    /// @notice More input left the contract than was authorized.
    error SpentTooMuch(uint256 spent, uint256 maxIn);
    /// @notice Less output arrived than the caller required.
    error ReceivedTooLittle(uint256 received, uint256 minOut);

    /// @notice Swaps up to `maxIn` of `tokenIn` for at least `minOut` of `tokenOut`.
    /// @param registry The venue allowlist.
    /// @param tokenIn The token being sold.
    /// @param tokenOut The token being bought.
    /// @param maxIn The most `tokenIn` the venue may take.
    /// @param minOut The least `tokenOut` that must arrive.
    /// @param call The venue call.
    /// @return spent The `tokenIn` that left this contract.
    /// @return received The `tokenOut` that arrived at this contract.
    function swap(
        VenueRegistry registry,
        IERC20 tokenIn,
        IERC20 tokenOut,
        uint256 maxIn,
        uint256 minOut,
        Call calldata call
    ) internal returns (uint256 spent, uint256 received) {
        if (address(tokenIn) == address(tokenOut)) revert SameToken();
        if (!registry.isVenue(call.target, call.spender)) revert VenueNotAllowed(call.target, call.spender);

        uint256 inBefore = tokenIn.balanceOf(address(this));
        uint256 outBefore = tokenOut.balanceOf(address(this));

        tokenIn.forceApprove(call.spender, maxIn);
        (bool ok, bytes memory returndata) = call.target.call(call.data);
        if (!ok) revert VenueCallFailed(returndata);
        tokenIn.forceApprove(call.spender, 0);

        uint256 inAfter = tokenIn.balanceOf(address(this));
        uint256 outAfter = tokenOut.balanceOf(address(this));

        spent = inBefore > inAfter ? inBefore - inAfter : 0;
        received = outAfter > outBefore ? outAfter - outBefore : 0;

        if (spent > maxIn) revert SpentTooMuch(spent, maxIn);
        if (received < minOut) revert ReceivedTooLittle(received, minOut);
    }
}
