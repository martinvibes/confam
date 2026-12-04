// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

import {Inbox} from "./Inbox.sol";
import {VenueRegistry} from "./VenueRegistry.sol";
import {IX402BatchSettlement} from "./interfaces/IX402BatchSettlement.sol";
import {VenueSwap} from "./libraries/VenueSwap.sol";

/// @title PayoutAccount
/// @notice A seller's payout account for x402 batch-settlement earnings. It converts what the seller earned
///         into the seller's currency and forwards it to the seller.
///
/// @dev Deployed as a minimal-proxy clone per seller by `PayoutAccountFactory`, together with an `Inbox`.
///      The inbox, not this account, is the `receiver` of the seller's payment channels. Earnings reach this
///      account only through `collect`, which cannot run during a swap. That matters because a swap is
///      judged by this account's balance changes: nothing but the swap itself, or a third party giving
///      money away, can change those balances while a venue call is in progress. See `Inbox`.
///
///      Buyers may pay in more than one token, and an FX venue may only trade one of them against the seller's
///      currency. On Celo, Textile FX quotes cNGN against USD₮ but not against USDC. So a conversion can take
///      two steps: `exchange` swaps a token into the account's bridge token and keeps it, and `payout` swaps
///      into the payout token and sends it to the recipient.
///
///      Invariant: tokens leave this account only
///        (a) to `recipient`, or
///        (b) to an allowlisted venue, inside a swap along a route the owner approved, at or above that
///            route's rate floor. The proceeds go to `recipient` (`payout`) or stay here (`exchange`).
///      The operator chooses when to convert, through which allowed venue, and with which order, but never
///      which routes exist or where the proceeds end up.
///
///      A route's rate floor is the security boundary for the operator key. Swap calldata is supplied by the
///      operator, so a stolen operator key could route an order of its own making through an allowed venue.
///      The worst it can do on one swap is convert at exactly the floor. `exchange` only ever runs into the
///      bridge token and never out of it, so funds cannot be cycled back and forth to repeat that loss. The
///      total exposure is the gap between market and floor on at most two swaps of the balance held. Owners
///      should keep floors close to the market rate and sweep the account often.
///
///      The account holds the seller's tokens between settlement and payout. An RFQ venue such as Textile FX
///      only issues a firm quote to a taker that already holds the sell token, so that order of events is
///      required, not incidental.
///
///      This contract deliberately does not implement ERC-1271. USD₮ on Celo accepts contract signatures for
///      `permit` and `transferWithAuthorization`, so a signature-validation hook here would hand the signing
///      key a way around the invariant above.
contract PayoutAccount is Initializable, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    /// @notice A conversion the owner allows, with the lowest rate they accept for it.
    /// @param tokenIn The token sold.
    /// @param tokenOut The token bought.
    /// @param minRateWad The lowest acceptable rate, in `tokenOut` base units per `tokenIn` base unit, scaled
    ///        by 1e18. It is expressed in base units, so it accounts for the two tokens' decimals. Zero
    ///        means the route is not allowed.
    struct Route {
        IERC20 tokenIn;
        IERC20 tokenOut;
        uint256 minRateWad;
    }

    /// @notice Initial configuration of an account. The factory derives the account address from it.
    /// @param owner Controls the configuration. Usually the seller's main wallet.
    /// @param operator May trigger conversions. Usually the seller's server key. Zero means owner only.
    /// @param recipient Where every payout is sent.
    /// @param payoutToken The token the seller wants to be paid in.
    /// @param bridgeToken The token other inputs may be exchanged into before payout. Zero disables `exchange`.
    /// @param routes The conversions allowed from the start.
    struct Config {
        address owner;
        address operator;
        address recipient;
        IERC20 payoutToken;
        IERC20 bridgeToken;
        Route[] routes;
    }

    uint256 private constant WAD = 1e18;

    /// @notice The venue allowlist shared by all accounts created from this implementation.
    VenueRegistry public immutable REGISTRY;
    /// @notice The x402 batch-settlement contract the seller's channels live on.
    IX402BatchSettlement public immutable SETTLEMENT;

    /// @notice Where the seller's earnings arrive before this account collects them.
    Inbox public inbox;

    /// @notice Controls the configuration.
    address public owner;
    /// @notice The account that may accept ownership, if a transfer is in progress.
    address public pendingOwner;
    /// @notice May trigger conversions alongside the owner.
    address public operator;
    /// @notice Where every payout is sent.
    address public recipient;
    /// @notice The token payouts are converted into.
    IERC20 public payoutToken;
    /// @notice The token other inputs may be exchanged into before payout. Zero when exchange is disabled.
    IERC20 public bridgeToken;
    /// @notice The rate floor of each allowed route, scaled by 1e18. Zero means the route is not allowed.
    mapping(IERC20 tokenIn => mapping(IERC20 tokenOut => uint256)) public minRateWad;

    /// @notice Emitted when input was converted and the proceeds were sent to the recipient.
    event PaidOut(
        address indexed tokenIn, uint256 spent, address indexed payoutToken, uint256 received, address indexed recipient
    );
    /// @notice Emitted when input was converted into the bridge token and kept in the account.
    event Exchanged(address indexed tokenIn, uint256 spent, address indexed tokenOut, uint256 received);
    /// @notice Emitted when earnings were moved from the inbox into the account.
    event Collected(address indexed token, uint256 amount);
    /// @notice Emitted when a token was sent to the recipient without conversion.
    event Forwarded(address indexed token, uint256 amount, address indexed recipient);
    /// @notice Emitted when a route's floor is set, including at initialization. Zero removes the route.
    event RouteSet(address indexed tokenIn, address indexed tokenOut, uint256 minRateWad);
    /// @notice Emitted when the bridge token changes, including at initialization.
    event BridgeTokenSet(address indexed bridgeToken);
    /// @notice Emitted when an ownership transfer is proposed.
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    /// @notice Emitted when ownership changes, including at initialization.
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    /// @notice Emitted when the operator changes, including at initialization.
    event OperatorSet(address indexed operator);
    /// @notice Emitted when the recipient changes, including at initialization.
    event RecipientSet(address indexed recipient);
    /// @notice Emitted when the payout token changes, including at initialization.
    event PayoutTokenSet(address indexed payoutToken);

    /// @notice The caller is not the owner.
    error NotOwner();
    /// @notice The caller is not the account proposed as the new owner.
    error NotPendingOwner();
    /// @notice The caller is neither the operator nor the owner.
    error NotOperator();
    /// @notice A required address was zero.
    error ZeroAddress();
    /// @notice The owner has not allowed converting `tokenIn` into `tokenOut`.
    error RouteNotSet(address tokenIn, address tokenOut);
    /// @notice `exchange` was called but the account has no bridge token.
    error BridgeNotSet();
    /// @notice The swap returned less per unit spent than the route's floor.
    error RateBelowFloor(uint256 received, uint256 spent, uint256 minRateWad);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyOperator() {
        if (msg.sender != operator && msg.sender != owner) revert NotOperator();
        _;
    }

    /// @param registry The venue allowlist. Fixed for every clone of this implementation.
    /// @param settlement The x402 batch-settlement contract. Fixed for every clone of this implementation.
    constructor(VenueRegistry registry, IX402BatchSettlement settlement) {
        REGISTRY = registry;
        SETTLEMENT = settlement;
        _disableInitializers();
    }

    /// @notice Sets the account's configuration. Callable once, by the factory in the creating transaction.
    /// @param config The seller's configuration.
    /// @param inbox_ The inbox created alongside this account.
    function initialize(Config calldata config, Inbox inbox_) external initializer {
        if (config.owner == address(0) || address(inbox_) == address(0)) revert ZeroAddress();
        inbox = inbox_;
        _setRecipient(config.recipient);
        _setPayoutToken(config.payoutToken);
        _setBridgeToken(config.bridgeToken);
        for (uint256 i = 0; i < config.routes.length; ++i) {
            _setRoute(config.routes[i].tokenIn, config.routes[i].tokenOut, config.routes[i].minRateWad);
        }

        owner = config.owner;
        emit OwnershipTransferred(address(0), config.owner);
        operator = config.operator;
        emit OperatorSet(config.operator);
    }

    /// @notice Brings the seller's earnings into the account: settles each token's claimed funds into the
    ///         inbox, then moves the inbox's balance here.
    /// @dev Shares the reentrancy lock with `payout` and `exchange`, so it cannot run during a swap. That is
    ///      what keeps incoming earnings from being counted as a swap's proceeds.
    /// @param tokens The tokens to collect.
    /// @return amounts The amount of each token that arrived in the account.
    function collect(
        IERC20[] calldata tokens
    ) external onlyOperator nonReentrant returns (uint256[] memory amounts) {
        Inbox from = inbox;
        amounts = new uint256[](tokens.length);
        for (uint256 i = 0; i < tokens.length; ++i) {
            SETTLEMENT.settle(address(from), address(tokens[i]));
            amounts[i] = from.sweep(tokens[i]);
            emit Collected(address(tokens[i]), amounts[i]);
        }
    }

    /// @notice Converts up to `amountIn` of `tokenIn` into the payout token and sends the proceeds to the recipient.
    /// @param tokenIn The token to sell. The owner must have allowed the route from it to the payout token.
    /// @param amountIn The most `tokenIn` the venue may take.
    /// @param minOut The least payout token the caller accepts, on top of the route's rate floor.
    /// @param call The venue call, for example the `transactions.swap` of a Textile firm quote that names
    ///        this account as taker.
    /// @return spent The `tokenIn` that was sold.
    /// @return received The payout token that was sent to the recipient.
    function payout(
        IERC20 tokenIn,
        uint256 amountIn,
        uint256 minOut,
        VenueSwap.Call calldata call
    ) external onlyOperator nonReentrant returns (uint256 spent, uint256 received) {
        IERC20 tokenOut = payoutToken;
        address to = recipient;

        (spent, received) = _swap(tokenIn, tokenOut, amountIn, minOut, call);

        tokenOut.safeTransfer(to, received);
        emit PaidOut(address(tokenIn), spent, address(tokenOut), received, to);
    }

    /// @notice Converts up to `amountIn` of `tokenIn` into the bridge token and keeps it in the account.
    /// @dev For a token a buyer paid in that has no venue against the payout token. The output is always the
    ///      bridge token, and `VenueSwap` rejects selling a token for itself, so the bridge token can never be
    ///      the input: funds move towards the payout and cannot be cycled.
    /// @param tokenIn The token to sell. The owner must have allowed the route from it to the bridge token.
    /// @param amountIn The most `tokenIn` the venue may take.
    /// @param minOut The least bridge token the caller accepts, on top of the route's rate floor.
    /// @param call The venue call.
    /// @return spent The `tokenIn` that was sold.
    /// @return received The bridge token that arrived and stays in the account.
    function exchange(
        IERC20 tokenIn,
        uint256 amountIn,
        uint256 minOut,
        VenueSwap.Call calldata call
    ) external onlyOperator nonReentrant returns (uint256 spent, uint256 received) {
        IERC20 tokenOut = bridgeToken;
        if (address(tokenOut) == address(0)) revert BridgeNotSet();

        (spent, received) = _swap(tokenIn, tokenOut, amountIn, minOut, call);

        emit Exchanged(address(tokenIn), spent, address(tokenOut), received);
    }

    /// @notice Sends `amount` of `token` to the recipient without converting it.
    /// @dev For totals below a venue's minimum size, or when no venue can quote.
    function forward(IERC20 token, uint256 amount) external onlyOperator nonReentrant {
        address to = recipient;
        token.safeTransfer(to, amount);
        emit Forwarded(address(token), amount, to);
    }

    /// @notice Allows a conversion and sets its rate floor, or removes it with a zero floor.
    /// @param tokenIn The token sold.
    /// @param tokenOut The token bought.
    /// @param newMinRateWad See `Route.minRateWad`.
    function setRoute(IERC20 tokenIn, IERC20 tokenOut, uint256 newMinRateWad) external onlyOwner {
        _setRoute(tokenIn, tokenOut, newMinRateWad);
    }

    /// @notice Changes the token `exchange` converts into. Zero disables `exchange`.
    function setBridgeToken(
        IERC20 newBridgeToken
    ) external onlyOwner {
        _setBridgeToken(newBridgeToken);
    }

    /// @notice Changes the operator. Zero removes the operator and leaves the owner as the only caller.
    function setOperator(
        address newOperator
    ) external onlyOwner {
        operator = newOperator;
        emit OperatorSet(newOperator);
    }

    /// @notice Changes where payouts are sent.
    function setRecipient(
        address newRecipient
    ) external onlyOwner {
        _setRecipient(newRecipient);
    }

    /// @notice Changes the token payouts are converted into. Routes are per token pair, so a route into the
    ///         new token must be set before a payout can run.
    function setPayoutToken(
        IERC20 newPayoutToken
    ) external onlyOwner {
        _setPayoutToken(newPayoutToken);
    }

    /// @notice Proposes a new owner. Nothing changes until that account calls `acceptOwnership`.
    function transferOwnership(
        address newOwner
    ) external onlyOwner {
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    /// @notice Completes an ownership transfer. Callable only by the proposed owner.
    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        emit OwnershipTransferred(owner, msg.sender);
        owner = msg.sender;
        pendingOwner = address(0);
    }

    /// @dev Swaps along an approved route and enforces its floor on the amounts that actually moved.
    function _swap(
        IERC20 tokenIn,
        IERC20 tokenOut,
        uint256 amountIn,
        uint256 minOut,
        VenueSwap.Call calldata call
    ) private returns (uint256 spent, uint256 received) {
        uint256 floor = minRateWad[tokenIn][tokenOut];
        // Selling a token for itself is rejected by VenueSwap; report that first, since no such route can exist.
        if (floor == 0 && address(tokenIn) != address(tokenOut)) {
            revert RouteNotSet(address(tokenIn), address(tokenOut));
        }

        (spent, received) = VenueSwap.swap(REGISTRY, tokenIn, tokenOut, amountIn, minOut, call);
        if (received * WAD < spent * floor) revert RateBelowFloor(received, spent, floor);
    }

    function _setRoute(IERC20 tokenIn, IERC20 tokenOut, uint256 newMinRateWad) private {
        minRateWad[tokenIn][tokenOut] = newMinRateWad;
        emit RouteSet(address(tokenIn), address(tokenOut), newMinRateWad);
    }

    function _setBridgeToken(
        IERC20 newBridgeToken
    ) private {
        bridgeToken = newBridgeToken;
        emit BridgeTokenSet(address(newBridgeToken));
    }

    function _setRecipient(
        address newRecipient
    ) private {
        if (newRecipient == address(0)) revert ZeroAddress();
        recipient = newRecipient;
        emit RecipientSet(newRecipient);
    }

    function _setPayoutToken(
        IERC20 newPayoutToken
    ) private {
        if (address(newPayoutToken) == address(0)) revert ZeroAddress();
        payoutToken = newPayoutToken;
        emit PayoutTokenSet(address(newPayoutToken));
    }
}
