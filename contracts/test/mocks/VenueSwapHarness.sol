// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {VenueRegistry} from "../../src/VenueRegistry.sol";
import {VenueSwap} from "../../src/libraries/VenueSwap.sol";

/// @dev Exposes the internal library function so it can be called with calldata. Test use only.
contract VenueSwapHarness {
    VenueRegistry public immutable REGISTRY;

    constructor(
        VenueRegistry registry
    ) {
        REGISTRY = registry;
    }

    function swap(
        IERC20 tokenIn,
        IERC20 tokenOut,
        uint256 maxIn,
        uint256 minOut,
        VenueSwap.Call calldata call
    ) external returns (uint256 spent, uint256 received) {
        return VenueSwap.swap(REGISTRY, tokenIn, tokenOut, maxIn, minOut, call);
    }
}
