// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {CeloAddresses} from "../../src/CeloAddresses.sol";
import {PayoutAccount} from "../../src/PayoutAccount.sol";
import {PayoutAccountFactory} from "../../src/PayoutAccountFactory.sol";
import {VenueRegistry} from "../../src/VenueRegistry.sol";
import {WalletDepositCollector} from "../../src/WalletDepositCollector.sol";
import {IX402BatchSettlement} from "../../src/interfaces/IX402BatchSettlement.sol";
import {VenueSwap} from "../../src/libraries/VenueSwap.sol";
import {Routes} from "../helpers/Routes.sol";
import {MockVenue} from "../mocks/MockVenue.sol";

/// @notice Runs Confam's contracts against live Celo mainnet state: the deployed x402 reference contract,
///         real USD₮ and real cNGN. Only the swap venue is a stand-in, because a Textile fill needs a
///         maker-signed order for a specific taker (see TextileReplay.t.sol for that path).
/// @dev Skipped unless CELO_RPC_URL is set, so the default test run stays offline.
contract CeloForkTest is Test {
    using SafeERC20 for IERC20;

    IX402BatchSettlement internal constant SETTLEMENT = IX402BatchSettlement(CeloAddresses.SETTLEMENT);
    IERC20 internal constant USDT = IERC20(CeloAddresses.USDT);
    IERC20 internal constant CNGN = IERC20(CeloAddresses.CNGN);

    bool internal forked;
    WalletDepositCollector internal collector;
    PayoutAccount internal account;
    address internal inbox;
    MockVenue internal venue;

    address internal buyer = makeAddr("buyer");
    address internal voucherSigner;
    uint256 internal voucherKey;
    address internal seller = makeAddr("seller");
    address internal sellerServer = makeAddr("sellerServer");
    address internal sellerWallet = makeAddr("sellerWallet");

    IX402BatchSettlement.ChannelConfig internal config;

    modifier onlyFork() {
        if (!forked) {
            vm.skip(true);
            return;
        }
        _;
    }

    function setUp() public {
        string memory rpc = vm.envOr("CELO_RPC_URL", string(""));
        if (bytes(rpc).length == 0) return;
        vm.createSelectFork(rpc);
        forked = true;

        (voucherSigner, voucherKey) = makeAddrAndKey("voucherSigner");

        collector = new WalletDepositCollector(SETTLEMENT);
        venue = new MockVenue();
        VenueRegistry registry = new VenueRegistry(address(this));
        registry.setVenue(address(venue), address(venue), true);

        (address accountAddress, address inboxAddress) = new PayoutAccountFactory(registry, SETTLEMENT).create(
            PayoutAccount.Config({
                owner: seller,
                operator: sellerServer,
                recipient: sellerWallet,
                payoutToken: CNGN,
                bridgeToken: IERC20(address(0)),
                routes: Routes.single(USDT, CNGN, 1000e18)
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
            token: address(USDT),
            withdrawDelay: 15 minutes,
            salt: keccak256("confam.fork-test")
        });

        deal(address(USDT), buyer, 10e6);
        deal(address(CNGN), address(venue), 1_000_000e6);
    }

    function _deposit(
        uint128 amount
    ) internal returns (bytes32 channelId) {
        vm.startPrank(buyer);
        USDT.forceApprove(address(collector), amount);
        channelId = collector.deposit(config, amount);
        vm.stopPrank();
    }

    function test_fork_referenceContractIsDeployed() public onlyFork {
        assertGt(address(SETTLEMENT).code.length, 0);
        assertTrue(SETTLEMENT.getChannelId(config) != bytes32(0));
        assertGt(CeloAddresses.TEXTILE_REACTOR.code.length, 0);
        assertGt(CeloAddresses.TEXTILE_VAULT_EXECUTOR.code.length, 0);
    }

    function test_fork_depositIntoRealSettlementContract() public onlyFork {
        uint256 escrowBefore = USDT.balanceOf(address(SETTLEMENT));

        bytes32 channelId = _deposit(5e6);

        (uint128 balance, uint128 totalClaimed) = SETTLEMENT.channels(channelId);
        assertEq(balance, 5e6);
        assertEq(totalClaimed, 0);
        assertEq(USDT.balanceOf(buyer), 5e6);
        assertEq(USDT.balanceOf(address(SETTLEMENT)) - escrowBefore, 5e6);
    }

    function test_fork_realTokensThroughPayoutAccount() public onlyFork {
        bytes32 channelId = _deposit(5e6);
        uint128 earned = 1_250_000;

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(voucherKey, SETTLEMENT.getVoucherDigest(channelId, earned));
        IX402BatchSettlement.VoucherClaim[] memory claims = new IX402BatchSettlement.VoucherClaim[](1);
        claims[0] = IX402BatchSettlement.VoucherClaim({
            voucher: IX402BatchSettlement.Voucher({channel: config, maxClaimableAmount: earned}),
            signature: abi.encodePacked(r, s, v),
            totalClaimed: earned
        });
        vm.prank(sellerServer);
        SETTLEMENT.claim(claims);

        // Earnings settle into the inbox on the real contract, and collect brings them into the account.
        IERC20[] memory tokens = new IERC20[](1);
        tokens[0] = USDT;
        vm.prank(sellerServer);
        account.collect(tokens);
        assertEq(USDT.balanceOf(address(account)), earned);
        assertEq(USDT.balanceOf(inbox), 0);

        uint256 naira = uint256(earned) * 1447;
        VenueSwap.Call memory fill = VenueSwap.Call({
            target: address(venue),
            spender: address(venue),
            data: abi.encodeCall(MockVenue.fill, (USDT, earned, CNGN, naira))
        });
        vm.prank(sellerServer);
        account.payout(USDT, earned, naira, fill);

        assertEq(CNGN.balanceOf(sellerWallet), naira);
        assertEq(USDT.balanceOf(address(account)), 0);
        assertEq(USDT.allowance(address(account), address(venue)), 0);
    }
}
