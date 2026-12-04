// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {CeloAddresses} from "../../src/CeloAddresses.sol";
import {Inbox} from "../../src/Inbox.sol";
import {PayoutAccount} from "../../src/PayoutAccount.sol";
import {VenueRegistry} from "../../src/VenueRegistry.sol";
import {IX402BatchSettlement} from "../../src/interfaces/IX402BatchSettlement.sol";
import {VenueSwap} from "../../src/libraries/VenueSwap.sol";
import {Routes} from "../helpers/Routes.sol";

/// @notice Proves that a `PayoutAccount` can be the taker of a Textile FX fill, using real fills.
///
/// @dev A Textile maker signs an order that only one named taker may fill, so a fork test cannot invent a
///      fill. Instead each case takes a USD₮ → cNGN fill that a wallet really made on Celo mainnet, forks
///      the chain at the block before it, puts `PayoutAccount` code at that wallet's address, and sends the
///      wallet's original calldata to Textile's reactor through `payout`. The maker's signature, the
///      reactor, the fee controller and both tokens are the live ones. What changes is that the taker is
///      now our contract, which approves, fills, checks its balance changes and forwards the cNGN.
///
///      Fixtures hold the original transaction input, which is public onchain data.
///      Skipped unless CELO_RPC_URL is set. The RPC must serve historical state (forno.celo.org does).
contract TextileReplayTest is Test {
    IERC20 internal constant USDT = IERC20(CeloAddresses.USDT);
    IERC20 internal constant CNGN = IERC20(CeloAddresses.CNGN);
    address internal constant REACTOR = CeloAddresses.TEXTILE_REACTOR;

    address internal seller = makeAddr("seller");
    address internal sellerServer = makeAddr("sellerServer");
    address internal sellerWallet = makeAddr("sellerWallet");

    struct Fill {
        string fixture; // original transaction input
        uint256 blockNumber; // block the fill was mined in
        address taker; // wallet that made the fill
        uint256 takerPays; // USD₮ that left the taker, fee included
        uint256 takerReceives; // cNGN the taker received
    }

    modifier onlyFork() {
        if (bytes(vm.envOr("CELO_RPC_URL", string(""))).length == 0) {
            vm.skip(true);
            return;
        }
        _;
    }

    /// Mainnet tx 0x3d87452f4788b0c749082464f93fa1069910747ada779db49f6f58e93eb10581:
    /// an exact-output fill, 1.107637 USD₮ for exactly 1,600 cNGN. The size of a small tab.
    function test_fork_replay_smallExactOutputFill() public onlyFork {
        _replay(
            Fill({
                fixture: "test/fork/fixtures/textile-fill-0x3d87452f.hex",
                blockNumber: 84_445_431,
                taker: 0x178977E82c4Df50D5a7465F4495170DFF9275363,
                takerPays: 1_107_637,
                takerReceives: 1_600_000_000
            })
        );
    }

    /// Mainnet tx 0x5f79064dd5258a9a7334a5d1f3ba2195e8042aba73379227df80ab508fd3373b:
    /// 199.57 USD₮ for 288,252.060438 cNGN.
    function test_fork_replay_largerFill() public onlyFork {
        _replay(
            Fill({
                fixture: "test/fork/fixtures/textile-fill-0x5f79064d.hex",
                blockNumber: 84_462_050,
                taker: 0x5Dc9C76C6999C6C604b3D91C040D17b125ca4581,
                takerPays: 199_570_000,
                takerReceives: 288_252_060_438
            })
        );
    }

    /// The same real order, but the caller demands more cNGN than the maker signed for.
    function test_fork_replay_revertsWhenCallerWantsMoreThanTheOrderPays() public onlyFork {
        Fill memory fill = Fill({
            fixture: "test/fork/fixtures/textile-fill-0x3d87452f.hex",
            blockNumber: 84_445_431,
            taker: 0x178977E82c4Df50D5a7465F4495170DFF9275363,
            takerPays: 1_107_637,
            takerReceives: 1_600_000_000
        });
        PayoutAccount account = _accountAt(fill);

        vm.expectRevert(
            abi.encodeWithSelector(VenueSwap.ReceivedTooLittle.selector, fill.takerReceives, fill.takerReceives + 1)
        );
        vm.prank(sellerServer);
        account.payout(USDT, fill.takerPays, fill.takerReceives + 1, _call(fill));
    }

    function _replay(
        Fill memory fill
    ) internal {
        PayoutAccount account = _accountAt(fill);
        uint256 usdtBefore = USDT.balanceOf(fill.taker);

        vm.prank(sellerServer);
        (uint256 spent, uint256 received) = account.payout(USDT, fill.takerPays, fill.takerReceives, _call(fill));

        assertEq(spent, fill.takerPays, "pays what the original taker paid, fee included");
        assertEq(received, fill.takerReceives, "receives what the original taker received");
        assertEq(CNGN.balanceOf(sellerWallet), fill.takerReceives, "cNGN is forwarded to the seller");
        assertEq(USDT.balanceOf(fill.taker), usdtBefore - fill.takerPays);
        assertEq(USDT.allowance(fill.taker, REACTOR), 0, "no approval is left behind");
    }

    /// Forks just before the fill and turns the taker's address into a PayoutAccount for `sellerWallet`.
    function _accountAt(
        Fill memory fill
    ) internal returns (PayoutAccount account) {
        vm.createSelectFork(vm.envString("CELO_RPC_URL"), fill.blockNumber - 1);

        VenueRegistry registry = new VenueRegistry(address(this));
        registry.setVenue(REACTOR, REACTOR, true);

        vm.etch(fill.taker, address(new PayoutAccount(registry, IX402BatchSettlement(CeloAddresses.SETTLEMENT))).code);
        account = PayoutAccount(fill.taker);
        account.initialize(
            PayoutAccount.Config({
                owner: seller,
                operator: sellerServer,
                recipient: sellerWallet,
                payoutToken: CNGN,
                bridgeToken: IERC20(address(0)),
                routes: Routes.single(USDT, CNGN, 1400e18)
            }),
            Inbox(makeAddr("inbox"))
        );
    }

    function _call(
        Fill memory fill
    ) internal view returns (VenueSwap.Call memory) {
        return
            VenueSwap.Call({target: REACTOR, spender: REACTOR, data: vm.parseBytes(vm.trim(vm.readFile(fill.fixture)))});
    }
}
