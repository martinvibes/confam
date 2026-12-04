// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {MockERC20} from "./MockERC20.sol";

/// @dev A swap venue that does exactly what its calldata says: pull `amountIn` from the caller and
///      pay `amountOut` from its own inventory. The caller chooses both amounts, which is the point:
///      the code under test must not trust them. Test use only.
contract MockVenue {
    using SafeERC20 for IERC20;

    error VenueDown();

    function fill(IERC20 tokenIn, uint256 amountIn, IERC20 tokenOut, uint256 amountOut) external {
        tokenIn.safeTransferFrom(msg.sender, address(this), amountIn);
        tokenOut.safeTransfer(msg.sender, amountOut);
    }

    /// @dev Takes `extra` beyond the pulled amount through the mock token's unguarded `seize`.
    function fillAndSeize(
        MockERC20 tokenIn,
        uint256 amountIn,
        uint256 extra,
        IERC20 tokenOut,
        uint256 amountOut
    ) external {
        IERC20(address(tokenIn)).safeTransferFrom(msg.sender, address(this), amountIn);
        tokenIn.seize(msg.sender, address(this), extra);
        tokenOut.safeTransfer(msg.sender, amountOut);
    }

    /// @dev Takes the input and pays the proceeds to someone other than the caller, as a router lets its
    ///      calldata name any recipient.
    function fillTo(IERC20 tokenIn, uint256 amountIn, IERC20 tokenOut, uint256 amountOut, address to) external {
        tokenIn.safeTransferFrom(msg.sender, address(this), amountIn);
        tokenOut.safeTransfer(to, amountOut);
    }

    /// @dev Takes the input, pays nothing, and makes an arbitrary call in the middle. It models a venue that
    ///      runs foreign code during a fill, for example through a token whose transfer function has a hook.
    function fillAndCall(IERC20 tokenIn, uint256 amountIn, address target, bytes calldata data) external {
        tokenIn.safeTransferFrom(msg.sender, address(this), amountIn);
        (bool ok, bytes memory returndata) = target.call(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(returndata, 0x20), mload(returndata))
            }
        }
    }

    function fail() external pure {
        revert VenueDown();
    }
}
