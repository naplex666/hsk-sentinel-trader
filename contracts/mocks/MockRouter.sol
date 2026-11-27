// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./MockPool.sol";

interface IERC20Minimal {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/// Minimal single-hop swap router for LOCAL testing only. Mirrors the
/// SwapRouter02 exactInputSingle signature so the agent's live code path is
/// exercised verbatim. Pricing comes from the MockPool (fixed price, no
/// slippage curve): USDT -> WHSK divides by price, WHSK -> USDT multiplies.
/// The router must be funded with both tokens at deploy.
contract MockRouter {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    MockPool public immutable pool;
    address public immutable usdt;
    address public immutable whsk;

    event Swap(
        address indexed sender,
        address indexed tokenIn,
        address indexed tokenOut,
        uint256 amountIn,
        uint256 amountOut
    );

    constructor(address _pool, address _usdt, address _whsk) {
        pool = MockPool(_pool);
        usdt = _usdt;
        whsk = _whsk;
    }

    function exactInputSingle(ExactInputSingleParams calldata params)
        external
        payable
        returns (uint256 amountOut)
    {
        uint256 price = pool.price(); // USDT per WHSK, 18 decimals
        require(price > 0, "price not set");
        if (params.tokenIn == usdt) {
            require(params.tokenOut == whsk, "bad pair");
            amountOut = (params.amountIn * 1e18) / price;
        } else if (params.tokenIn == whsk) {
            require(params.tokenOut == usdt, "bad pair");
            amountOut = (params.amountIn * price) / 1e18;
        } else {
            revert("unknown tokenIn");
        }
        require(amountOut >= params.amountOutMinimum, "too little output");
        require(
            IERC20Minimal(params.tokenIn).transferFrom(msg.sender, address(this), params.amountIn),
            "pull failed"
        );
        require(
            IERC20Minimal(params.tokenOut).transfer(params.recipient, amountOut),
            "pay failed"
        );
        emit Swap(msg.sender, params.tokenIn, params.tokenOut, params.amountIn, amountOut);
    }
}
