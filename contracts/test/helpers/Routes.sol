// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {PayoutAccount} from "../../src/PayoutAccount.sol";

/// @dev Builds route lists for test configurations. Test use only.
library Routes {
    function single(
        IERC20 tokenIn,
        IERC20 tokenOut,
        uint256 minRateWad
    ) internal pure returns (PayoutAccount.Route[] memory routes) {
        routes = new PayoutAccount.Route[](1);
        routes[0] = PayoutAccount.Route({tokenIn: tokenIn, tokenOut: tokenOut, minRateWad: minRateWad});
    }
}
