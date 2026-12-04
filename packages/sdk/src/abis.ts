import { parseAbi } from "viem";

export const erc20Abi = parseAbi([
  "function approve(address spender, uint256 amount)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
]);

const channelConfig =
  "struct ChannelConfig { address payer; address payerAuthorizer; address receiver; address receiverAuthorizer; address token; uint40 withdrawDelay; bytes32 salt; }";

export const walletDepositCollectorAbi = parseAbi([
  channelConfig,
  "function deposit(ChannelConfig config, uint128 amount) returns (bytes32 channelId)",
  "event Funded(bytes32 indexed channelId, address indexed funder, address indexed payer, address token, uint256 amount)",
]);

const payoutRoute = "struct Route { address tokenIn; address tokenOut; uint256 minRateWad; }";
const payoutConfig =
  "struct Config { address owner; address operator; address recipient; address payoutToken; address bridgeToken; Route[] routes; }";

export const payoutAccountFactoryAbi = parseAbi([
  payoutRoute,
  payoutConfig,
  "function create(Config config, bytes32 salt) returns (address account, address inbox)",
  "function predict(Config config, bytes32 salt) view returns (address account, address inbox)",
  "event AccountCreated(address indexed account, address indexed owner, address indexed recipient, address inbox, address payoutToken)",
]);

export const payoutAccountAbi = parseAbi([
  "struct Call { address target; address spender; bytes data; }",
  "function payout(address tokenIn, uint256 amountIn, uint256 minOut, Call call) returns (uint256 spent, uint256 received)",
  "function exchange(address tokenIn, uint256 amountIn, uint256 minOut, Call call) returns (uint256 spent, uint256 received)",
  "function collect(address[] tokens) returns (uint256[] amounts)",
  "function forward(address token, uint256 amount)",
  "function inbox() view returns (address)",
  "function SETTLEMENT() view returns (address)",
  "event Collected(address indexed token, uint256 amount)",
  "function setRoute(address tokenIn, address tokenOut, uint256 newMinRateWad)",
  "function bridgeToken() view returns (address)",
  "function owner() view returns (address)",
  "function operator() view returns (address)",
  "function recipient() view returns (address)",
  "function payoutToken() view returns (address)",
  "function minRateWad(address tokenIn, address tokenOut) view returns (uint256)",
  "event PaidOut(address indexed tokenIn, uint256 spent, address indexed payoutToken, uint256 received, address indexed recipient)",
  "event Exchanged(address indexed tokenIn, uint256 spent, address indexed tokenOut, uint256 received)",
  "error NotOperator()",
  "error RouteNotSet(address tokenIn, address tokenOut)",
  "error BridgeNotSet()",
  "error RateBelowFloor(uint256 received, uint256 spent, uint256 minRateWad)",
  "error VenueNotAllowed(address target, address spender)",
  "error VenueCallFailed(bytes returndata)",
  "error ReceivedTooLittle(uint256 received, uint256 minOut)",
  "error SpentTooMuch(uint256 spent, uint256 maxIn)",
]);

export const venueRegistryAbi = parseAbi([
  "function setVenue(address target, address spender, bool allowed)",
  "function isVenue(address target, address spender) view returns (bool)",
]);

export const uniswapRouterAbi = parseAbi([
  "struct ExactInputSingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }",
  "function exactInputSingle(ExactInputSingleParams params) payable returns (uint256 amountOut)",
]);

export const uniswapQuoterAbi = parseAbi([
  "struct QuoteExactInputSingleParams { address tokenIn; address tokenOut; uint256 amountIn; uint24 fee; uint160 sqrtPriceLimitX96; }",
  "function quoteExactInputSingle(QuoteExactInputSingleParams params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

export const batchSettlementAbi = parseAbi([
  "function receivers(address receiver, address token) view returns (uint128 totalClaimed, uint128 totalSettled)",
]);
