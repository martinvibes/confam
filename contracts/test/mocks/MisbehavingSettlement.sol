// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IDepositCollector} from "../../src/interfaces/IDepositCollector.sol";
import {IX402BatchSettlement} from "../../src/interfaces/IX402BatchSettlement.sol";

/// @dev A settlement contract that asks the collector for more than the deposit it was given.
///      The real contract never does this; the collector must not rely on that. Test use only.
contract MisbehavingSettlement {
    function getChannelId(
        IX402BatchSettlement.ChannelConfig calldata
    ) external pure returns (bytes32) {
        return bytes32(uint256(1));
    }

    function deposit(
        IX402BatchSettlement.ChannelConfig calldata config,
        uint128 amount,
        address collector,
        bytes calldata collectorData
    ) external {
        IDepositCollector(collector).collect(
            config.payer, config.token, uint256(amount) + 1, bytes32(uint256(1)), collectorData
        );
    }
}
