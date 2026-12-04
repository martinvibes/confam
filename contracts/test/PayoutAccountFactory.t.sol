// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Errors} from "@openzeppelin/contracts/utils/Errors.sol";

import {PayoutAccount} from "../src/PayoutAccount.sol";
import {PayoutAccountFactory} from "../src/PayoutAccountFactory.sol";
import {VenueRegistry} from "../src/VenueRegistry.sol";
import {Routes} from "./helpers/Routes.sol";

contract PayoutAccountFactoryTest is Test {
    VenueRegistry internal registry;
    PayoutAccountFactory internal factory;

    address internal seller = makeAddr("seller");
    address internal recipient = makeAddr("recipient");
    address internal token = makeAddr("token");
    address internal usdt = makeAddr("usdt");

    function setUp() public {
        registry = new VenueRegistry(makeAddr("registryOwner"));
        factory = new PayoutAccountFactory(registry);
    }

    function _config() internal view returns (PayoutAccount.Config memory) {
        return PayoutAccount.Config({
            owner: seller,
            operator: address(0),
            recipient: recipient,
            payoutToken: IERC20(token),
            bridgeToken: IERC20(address(0)),
            routes: Routes.single(IERC20(usdt), IERC20(token), 1400e18)
        });
    }

    function test_create_addressMatchesPredict() public {
        address predicted = factory.predict(_config(), bytes32(uint256(7)));

        vm.expectEmit(true, true, true, true, address(factory));
        emit PayoutAccountFactory.AccountCreated(predicted, seller, recipient, token);
        address account = factory.create(_config(), bytes32(uint256(7)));

        assertEq(account, predicted);
        assertEq(PayoutAccount(account).owner(), seller);
    }

    function test_create_sameConfigTwice_reverts() public {
        factory.create(_config(), bytes32(0));

        vm.expectRevert(Errors.FailedDeployment.selector);
        factory.create(_config(), bytes32(0));
    }

    /// The address commits to the whole configuration, so nobody can pre-create a seller's account
    /// at the expected address with a different recipient.
    function test_create_differentConfig_differentAddress() public {
        PayoutAccount.Config memory hijacked = _config();
        hijacked.recipient = makeAddr("attacker");

        assertTrue(factory.predict(_config(), bytes32(0)) != factory.predict(hijacked, bytes32(0)));
        assertTrue(factory.predict(_config(), bytes32(0)) != factory.predict(_config(), bytes32(uint256(1))));
    }
}
