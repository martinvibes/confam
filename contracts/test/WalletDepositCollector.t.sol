// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {WalletDepositCollector} from "../src/WalletDepositCollector.sol";
import {IX402BatchSettlement} from "../src/interfaces/IX402BatchSettlement.sol";
import {MisbehavingSettlement} from "./mocks/MisbehavingSettlement.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockTether} from "./mocks/MockTether.sol";
import {x402BatchSettlement} from "./vendor/x402/x402BatchSettlement.sol";

contract WalletDepositCollectorTest is Test {
    IX402BatchSettlement internal settlement;
    WalletDepositCollector internal collector;
    MockERC20 internal usd;

    address internal payer = makeAddr("payer");
    address internal payerAuthorizer = makeAddr("payerAuthorizer");
    address internal receiver = makeAddr("receiver");
    address internal receiverAuthorizer = makeAddr("receiverAuthorizer");
    address internal sponsor = makeAddr("sponsor");
    address internal attacker = makeAddr("attacker");

    function setUp() public {
        settlement = IX402BatchSettlement(address(new x402BatchSettlement()));
        collector = new WalletDepositCollector(settlement);
        usd = new MockERC20("Dollar", "USD", 6);

        usd.mint(payer, 100e6);
        usd.mint(sponsor, 100e6);
    }

    function _config(
        address token
    ) internal view returns (IX402BatchSettlement.ChannelConfig memory) {
        return IX402BatchSettlement.ChannelConfig({
            payer: payer,
            payerAuthorizer: payerAuthorizer,
            receiver: receiver,
            receiverAuthorizer: receiverAuthorizer,
            token: token,
            withdrawDelay: 15 minutes,
            salt: bytes32(0)
        });
    }

    function _balance(
        bytes32 channelId
    ) internal view returns (uint128 balance) {
        (balance,) = settlement.channels(channelId);
    }

    function test_deposit_fundsChannelFromCaller() public {
        IX402BatchSettlement.ChannelConfig memory config = _config(address(usd));
        bytes32 expectedId = settlement.getChannelId(config);

        vm.startPrank(payer);
        usd.approve(address(collector), 5e6);
        vm.expectEmit(true, true, true, true, address(collector));
        emit WalletDepositCollector.Funded(expectedId, payer, payer, address(usd), 5e6);
        bytes32 channelId = collector.deposit(config, 5e6);
        vm.stopPrank();

        assertEq(channelId, expectedId);
        assertEq(_balance(channelId), 5e6);
        assertEq(usd.balanceOf(payer), 95e6);
        assertEq(usd.balanceOf(address(settlement)), 5e6);
        assertEq(usd.balanceOf(address(collector)), 0);
        assertEq(usd.allowance(payer, address(collector)), 0);
    }

    /// An owner can fund their agent's channel directly. The channel still belongs to the payer.
    function test_deposit_funderMayDifferFromPayer() public {
        IX402BatchSettlement.ChannelConfig memory config = _config(address(usd));

        vm.startPrank(sponsor);
        usd.approve(address(collector), 5e6);
        bytes32 channelId = collector.deposit(config, 5e6);
        vm.stopPrank();

        assertEq(_balance(channelId), 5e6);
        assertEq(usd.balanceOf(sponsor), 95e6);
        assertEq(usd.balanceOf(payer), 100e6);
    }

    function test_deposit_topUpAddsToBalance() public {
        IX402BatchSettlement.ChannelConfig memory config = _config(address(usd));

        vm.startPrank(payer);
        usd.approve(address(collector), 8e6);
        bytes32 channelId = collector.deposit(config, 5e6);
        collector.deposit(config, 3e6);
        vm.stopPrank();

        assertEq(_balance(channelId), 8e6);
    }

    function test_collect_revertsWhenNotSettlement() public {
        vm.expectRevert(WalletDepositCollector.OnlySettlement.selector);
        vm.prank(attacker);
        collector.collect(payer, address(usd), 5e6, bytes32(0), "");
    }

    /// The victim has approved the collector. The attacker goes around `deposit` and asks the settlement
    /// contract to collect into a channel whose voucher key the attacker controls.
    function test_directSettlementDeposit_cannotPullVictimApproval() public {
        vm.prank(payer);
        usd.approve(address(collector), type(uint256).max);

        IX402BatchSettlement.ChannelConfig memory hostile = _config(address(usd));
        hostile.payerAuthorizer = attacker;
        hostile.receiver = attacker;
        hostile.receiverAuthorizer = attacker;

        vm.expectRevert(WalletDepositCollector.NoDepositInProgress.selector);
        vm.prank(attacker);
        settlement.deposit(hostile, 50e6, address(collector), "");

        assertEq(usd.balanceOf(payer), 100e6);
    }

    function test_deposit_revertsWhenSettlementAsksForADifferentDeposit() public {
        WalletDepositCollector bound =
            new WalletDepositCollector(IX402BatchSettlement(address(new MisbehavingSettlement())));

        vm.startPrank(payer);
        usd.approve(address(bound), type(uint256).max);
        vm.expectRevert(WalletDepositCollector.DepositMismatch.selector);
        bound.deposit(_config(address(usd)), 5e6);
        vm.stopPrank();
    }

    function test_deposit_worksWithTetherLikeToken() public {
        MockTether usdt = new MockTether();
        usdt.mint(payer, 100e6);
        IX402BatchSettlement.ChannelConfig memory config = _config(address(usdt));

        vm.startPrank(payer);
        usdt.approve(address(collector), 5e6);
        bytes32 channelId = collector.deposit(config, 5e6);
        vm.stopPrank();

        assertEq(_balance(channelId), 5e6);
        assertEq(usdt.balanceOf(payer), 95e6);
    }

    function test_constructor_revertsOnZeroSettlement() public {
        vm.expectRevert(WalletDepositCollector.ZeroAddress.selector);
        new WalletDepositCollector(IX402BatchSettlement(address(0)));
    }
}
