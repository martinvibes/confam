// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

import {VenueRegistry} from "./VenueRegistry.sol";
import {VenueSwap} from "./libraries/VenueSwap.sol";

/// @title PayoutAccount
/// @notice A seller's receiving account for x402 batch-settlement earnings. It converts what it receives into
///         a local stablecoin and forwards it to the seller.
///
/// @dev Deployed as a minimal-proxy clone per seller by `PayoutAccountFactory` and named as the `receiver` of
///      the seller's payment channels. `x402BatchSettlement.settle` sweeps a receiver's claimed funds in one
///      transfer, so a receiver address must belong to exactly one seller.
///
///      Invariant: tokens leave this account only
///        (a) to `recipient`, or
///        (b) to an allowlisted venue inside a swap that returns at least `minRateWad` per unit spent.
///      The operator chooses when to convert, through which allowed venue, and with which order, but never
///      where the proceeds end up.
///
///      The rate floor is the security boundary for the operator key, and it must be greater than zero.
///      Swap calldata is supplied by the operator, so a stolen operator key could route an order of its own
///      making through an allowed venue. The worst it can do is convert at exactly the floor: the loss is
///      the gap between the market rate and the floor, on the balance held at that moment. Owners should
///      keep the floor close to the market rate and sweep the account often.
///
///      The account holds the seller's input token between settlement and payout. An RFQ venue such as
///      Textile FX only issues a firm quote to a taker that already holds the sell token, so that order of
///      events is required, not incidental.
///
///      This contract deliberately does not implement ERC-1271. USD₮ on Celo accepts contract signatures for
///      `permit` and `transferWithAuthorization`, so a signature-validation hook here would hand the signing
///      key a way around the invariant above.
contract PayoutAccount is Initializable, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    /// @notice Initial configuration of an account. The factory derives the account address from it.
    /// @param owner Controls the configuration. Usually the seller's main wallet.
    /// @param operator May trigger payouts. Usually the seller's server key. Zero means owner only.
    /// @param recipient Where every payout is sent.
    /// @param payoutToken The token the seller wants to be paid in.
    /// @param minRateWad The lowest acceptable rate, in payout-token base units per input-token base unit,
    ///        scaled by 1e18. Must be greater than zero. It is expressed in base units, so it has to be set
    ///        for the decimals of the tokens in use (USD₮ and cNGN on Celo both use 6).
    struct Config {
        address owner;
        address operator;
        address recipient;
        IERC20 payoutToken;
        uint256 minRateWad;
    }

    uint256 private constant WAD = 1e18;

    /// @notice The venue allowlist shared by all accounts created from this implementation.
    VenueRegistry public immutable REGISTRY;

    /// @notice Controls the configuration.
    address public owner;
    /// @notice May trigger payouts alongside the owner.
    address public operator;
    /// @notice Where every payout is sent.
    address public recipient;
    /// @notice The token payouts are converted into.
    IERC20 public payoutToken;
    /// @notice The lowest acceptable conversion rate, scaled by 1e18.
    uint256 public minRateWad;

    /// @notice Emitted when input was converted and the proceeds were sent to the recipient.
    event PaidOut(
        address indexed tokenIn, uint256 spent, address indexed payoutToken, uint256 received, address indexed recipient
    );
    /// @notice Emitted when a token was sent to the recipient without conversion.
    event Forwarded(address indexed token, uint256 amount, address indexed recipient);
    /// @notice Emitted when ownership changes, including at initialization.
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    /// @notice Emitted when the operator changes, including at initialization.
    event OperatorSet(address indexed operator);
    /// @notice Emitted when the recipient changes, including at initialization.
    event RecipientSet(address indexed recipient);
    /// @notice Emitted when the payout token changes, including at initialization.
    event PayoutTokenSet(address indexed payoutToken);
    /// @notice Emitted when the rate floor changes, including at initialization.
    event MinRateSet(uint256 minRateWad);

    /// @notice The caller is not the owner.
    error NotOwner();
    /// @notice The caller is neither the operator nor the owner.
    error NotOperator();
    /// @notice A required address was zero.
    error ZeroAddress();
    /// @notice The rate floor was zero. A zero floor would let the operator sell the balance for nothing.
    error ZeroRateFloor();
    /// @notice The swap returned less per unit spent than the owner's floor.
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
    constructor(
        VenueRegistry registry
    ) {
        REGISTRY = registry;
        _disableInitializers();
    }

    /// @notice Sets the account's configuration. Callable once, by the factory in the creating transaction.
    function initialize(
        Config calldata config
    ) external initializer {
        if (config.owner == address(0)) revert ZeroAddress();
        _setRecipient(config.recipient);
        _setPayoutToken(config.payoutToken);

        owner = config.owner;
        emit OwnershipTransferred(address(0), config.owner);
        operator = config.operator;
        emit OperatorSet(config.operator);
        _setMinRateWad(config.minRateWad);
    }

    /// @notice Converts up to `amountIn` of `tokenIn` into the payout token and sends the proceeds to the recipient.
    /// @param tokenIn The token to sell. Usually USD₮ swept in by `x402BatchSettlement.settle`.
    /// @param amountIn The most `tokenIn` the venue may take.
    /// @param minOut The least payout token the caller accepts, on top of the owner's rate floor.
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

        (spent, received) = VenueSwap.swap(REGISTRY, tokenIn, tokenOut, amountIn, minOut, call);
        if (received * WAD < spent * minRateWad) revert RateBelowFloor(received, spent, minRateWad);

        tokenOut.safeTransfer(to, received);
        emit PaidOut(address(tokenIn), spent, address(tokenOut), received, to);
    }

    /// @notice Sends `amount` of `token` to the recipient without converting it.
    /// @dev For totals below a venue's minimum size, or when no venue can quote.
    function forward(IERC20 token, uint256 amount) external onlyOperator nonReentrant {
        address to = recipient;
        token.safeTransfer(to, amount);
        emit Forwarded(address(token), amount, to);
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

    /// @notice Changes the token payouts are converted into.
    function setPayoutToken(
        IERC20 newPayoutToken
    ) external onlyOwner {
        _setPayoutToken(newPayoutToken);
    }

    /// @notice Changes the rate floor. See `Config.minRateWad` for units. Must be greater than zero.
    function setMinRateWad(
        uint256 newMinRateWad
    ) external onlyOwner {
        _setMinRateWad(newMinRateWad);
    }

    /// @notice Hands the account to a new owner.
    function transferOwnership(
        address newOwner
    ) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    function _setMinRateWad(
        uint256 newMinRateWad
    ) private {
        if (newMinRateWad == 0) revert ZeroRateFloor();
        minRateWad = newMinRateWad;
        emit MinRateSet(newMinRateWad);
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
