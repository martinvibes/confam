// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {PayoutAccount} from "../src/PayoutAccount.sol";
import {PayoutAccountFactory} from "../src/PayoutAccountFactory.sol";
import {VenueRegistry} from "../src/VenueRegistry.sol";
import {WalletDepositCollector} from "../src/WalletDepositCollector.sol";
import {IX402BatchSettlement} from "../src/interfaces/IX402BatchSettlement.sol";
import {VenueSwap} from "../src/libraries/VenueSwap.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockTether} from "./mocks/MockTether.sol";
import {MockVenue} from "./mocks/MockVenue.sol";
import {Routes} from "./helpers/Routes.sol";
import {x402BatchSettlement} from "./vendor/x402/x402BatchSettlement.sol";

/// @notice The whole life of a tab, against the unmodified x402 reference contract:
///         a buyer funds a channel from their wallet, pays with a signed voucher, and the seller
///         claims, settles into their payout account and is paid in the local stablecoin.
contract EndToEndTest is Test {
    IX402BatchSettlement internal settlement;
    WalletDepositCollector internal collector;
    VenueRegistry internal registry;
    PayoutAccountFactory internal factory;
    PayoutAccount internal account;
    address internal inbox;
    MockVenue internal venue;
    MockTether internal tether;
    IERC20 internal usdt;
    MockERC20 internal ngn;

    address internal buyer = makeAddr("buyer");
    address internal voucherSigner;
    uint256 internal voucherKey;
    address internal seller = makeAddr("seller");
    address internal sellerServer = makeAddr("sellerServer");
    address internal sellerWallet = makeAddr("sellerWallet");
    address internal anyone = makeAddr("anyone");

    uint128 internal constant DEPOSIT = 5_000_000; // 5.000000 USD₮
    uint128 internal constant EARNED = 1_250_000; // 1.250000 USD₮
    uint256 internal constant RATE = 1447; // local units per dollar unit

    IX402BatchSettlement.ChannelConfig internal config;
    bytes32 internal channelId;

    function setUp() public {
        (voucherSigner, voucherKey) = makeAddrAndKey("voucherSigner");

        settlement = IX402BatchSettlement(address(new x402BatchSettlement()));
        collector = new WalletDepositCollector(settlement);
        registry = new VenueRegistry(address(this));
        factory = new PayoutAccountFactory(registry, settlement);
        venue = new MockVenue();
        registry.setVenue(address(venue), address(venue), true);

        tether = new MockTether();
        usdt = IERC20(address(tether));
        ngn = new MockERC20("Naira", "NGN", 6);
        tether.mint(buyer, 10_000_000);
        ngn.mint(address(venue), 1_000_000_000e6);

        (address accountAddress, address inboxAddress) = factory.create(
            PayoutAccount.Config({
                owner: seller,
                operator: sellerServer,
                recipient: sellerWallet,
                payoutToken: IERC20(address(ngn)),
                bridgeToken: IERC20(address(0)),
                routes: Routes.single(usdt, IERC20(address(ngn)), 1400e18)
            }),
            bytes32(0)
        );
        account = PayoutAccount(accountAddress);
        inbox = inboxAddress;

        config = IX402BatchSettlement.ChannelConfig({
            payer: buyer,
            payerAuthorizer: voucherSigner,
            receiver: inbox,
            receiverAuthorizer: sellerServer,
            token: address(usdt),
            withdrawDelay: 15 minutes,
            salt: bytes32(0)
        });

        // Called on the concrete type: USD₮-style tokens return no value, which the IERC20 ABI would reject.
        vm.startPrank(buyer);
        tether.approve(address(collector), DEPOSIT);
        channelId = collector.deposit(config, DEPOSIT);
        vm.stopPrank();
    }

    function _tokens(
        IERC20 token
    ) internal pure returns (IERC20[] memory tokens) {
        tokens = new IERC20[](1);
        tokens[0] = token;
    }

    function _claim(
        uint128 cumulative
    ) internal {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(voucherKey, settlement.getVoucherDigest(channelId, cumulative));

        IX402BatchSettlement.VoucherClaim[] memory claims = new IX402BatchSettlement.VoucherClaim[](1);
        claims[0] = IX402BatchSettlement.VoucherClaim({
            voucher: IX402BatchSettlement.Voucher({channel: config, maxClaimableAmount: cumulative}),
            signature: abi.encodePacked(r, s, v),
            totalClaimed: cumulative
        });

        vm.prank(sellerServer);
        settlement.claim(claims);
    }

    function test_tab_depositVoucherClaimSettlePayout() public {
        _claim(EARNED);

        // Anyone may sweep a receiver's claimed funds to it. They land in the seller's inbox.
        vm.prank(anyone);
        settlement.settle(inbox, address(usdt));
        assertEq(usdt.balanceOf(inbox), EARNED);

        // The seller's agent brings them into the payout account, outside any swap.
        vm.prank(sellerServer);
        account.collect(_tokens(usdt));
        assertEq(usdt.balanceOf(address(account)), EARNED);
        assertEq(usdt.balanceOf(inbox), 0);

        VenueSwap.Call memory fill = VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(MockVenue.fill, (usdt, EARNED, IERC20(address(ngn)), EARNED * RATE))
        });
        vm.prank(sellerServer);
        account.payout(usdt, EARNED, 0, fill);

        assertEq(ngn.balanceOf(sellerWallet), 1_808_750_000, "seller is paid 1,808.75 in the local token");
        assertEq(usdt.balanceOf(address(account)), 0);
        assertEq(ngn.balanceOf(address(account)), 0);

        (uint128 balance, uint128 totalClaimed) = settlement.channels(channelId);
        assertEq(balance, DEPOSIT);
        assertEq(totalClaimed, EARNED);
    }

    function test_tab_refundReturnsRemainderToPayer() public {
        _claim(EARNED);

        vm.prank(sellerServer);
        settlement.refund(config, type(uint128).max);

        assertEq(usdt.balanceOf(buyer), 10_000_000 - EARNED, "buyer gets back everything they did not spend");
        (uint128 balance, uint128 totalClaimed) = settlement.channels(channelId);
        assertEq(balance, EARNED);
        assertEq(totalClaimed, EARNED);
    }

    /// A newer voucher supersedes an older one, and the seller is only ever paid the difference.
    function test_tab_secondClaimPaysOnlyTheDelta() public {
        _claim(EARNED);
        _claim(EARNED + 500_000);

        // collect settles the inbox's claimed funds itself, so no separate settle is needed.
        vm.prank(sellerServer);
        account.collect(_tokens(usdt));

        assertEq(usdt.balanceOf(address(account)), EARNED + 500_000);
    }
}
