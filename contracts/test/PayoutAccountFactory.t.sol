// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Errors} from "@openzeppelin/contracts/utils/Errors.sol";

import {Inbox} from "../src/Inbox.sol";
import {PayoutAccount} from "../src/PayoutAccount.sol";
import {PayoutAccountFactory} from "../src/PayoutAccountFactory.sol";
import {VenueRegistry} from "../src/VenueRegistry.sol";
import {IX402BatchSettlement} from "../src/interfaces/IX402BatchSettlement.sol";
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
        factory = new PayoutAccountFactory(registry, IX402BatchSettlement(makeAddr("settlement")));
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
        (address predicted, address predictedInbox) = factory.predict(_config(), bytes32(uint256(7)));

        vm.expectEmit(true, true, true, true, address(factory));
        emit PayoutAccountFactory.AccountCreated(predicted, seller, recipient, predictedInbox, token);
        (address account, address inbox) = factory.create(_config(), bytes32(uint256(7)));

        assertEq(inbox, predictedInbox);
        assertTrue(inbox != account);
        assertEq(Inbox(inbox).account(), account);
        assertEq(address(PayoutAccount(account).inbox()), inbox);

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

        (address account, address inbox) = factory.predict(_config(), bytes32(0));
        (address hijackedAccount, address hijackedInbox) = factory.predict(hijacked, bytes32(0));
        (address saltedAccount,) = factory.predict(_config(), bytes32(uint256(1)));

        assertTrue(account != hijackedAccount);
        assertTrue(inbox != hijackedInbox, "the address a seller advertises commits to the configuration too");
        assertTrue(account != saltedAccount);
    }
}
