// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Minimal price-holder mock for LOCAL testing only. Holds a single price
/// (USDT per WHSK, 18 decimals) that the test driver sets. It is NOT a
/// Uniswap V3 pool — it only answers "what is the price right now", which is
/// all the local execution proof needs.
contract MockPool {
    uint256 public price; // USDT per WHSK, 18 decimals (e.g. 78e18 = $78)
    address public token0; // USDT
    address public token1; // WHSK

    event PriceSet(uint256 price);

    constructor(address _token0, address _token1, uint256 _price) {
        token0 = _token0;
        token1 = _token1;
        price = _price;
    }

    function setPrice(uint256 _price) external {
        price = _price;
        emit PriceSet(_price);
    }
}
