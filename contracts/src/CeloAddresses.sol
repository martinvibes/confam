// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title CeloAddresses
/// @notice Addresses on Celo mainnet (chain id 42220) that Confam integrates with.
/// @dev Sources: the x402 `batch-settlement` EVM specification (canonical CREATE2 address) and
///      Textile's address book. Each was confirmed to hold code on 4 December 2026.
library CeloAddresses {
    /// @notice The x402 `batch-settlement` reference contract.
    address internal constant SETTLEMENT = 0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003;

    /// @notice Tether USD (USD₮), 6 decimals.
    address internal constant USDT = 0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e;

    /// @notice USDC, 6 decimals.
    address internal constant USDC = 0xcebA9300f2b948710d2653dD7B07f33A8B32118C;

    /// @notice cNGN, the naira stablecoin, 6 decimals.
    address internal constant CNGN = 0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f;

    /// @notice Textile FX settlement reactor. Target and spender for most firm quotes.
    address internal constant TEXTILE_REACTOR = 0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3;

    /// @notice Textile FX vault order executor. Target and spender when a quote fills from an operator vault.
    address internal constant TEXTILE_VAULT_EXECUTOR = 0x01b006d5c687bde182aa36F542f1f014144742e2;

    /// @notice Uniswap v3 SwapRouter02. Used to exchange one dollar stablecoin for another, where Textile is thin.
    address internal constant UNISWAP_ROUTER = 0x5615CDAb10dc425a742d643d949a7F474C01abc4;
}
