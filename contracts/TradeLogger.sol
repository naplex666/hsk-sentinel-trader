// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// On-chain record of the agent's executed trades (HSK Chain).
/// Storage holds ONLY aggregates (cheap gas); every trade is an event for
/// off-chain indexing. The agent (owner) logs each executed swap and
/// checkpoints equity; anyone can read the aggregates.
///
/// Deploy (testnet 133 / mainnet 177) with scripts/deploy-tradelogger.ts.
/// NOT deployed yet — no live deployment is made from this repo without
/// an explicit decision (winners must deploy on mainnet to claim).
contract TradeLogger {
    address public owner;
    uint256 public tradeCount;
    int256 public totalPnlUsdt6; // signed, 6 decimals (USDT)
    int256 public lastEquityUsdt6; // signed, 6 decimals (USDT)
    uint256 public lastCheckpointAt;

    event TradeLogged(
        uint256 indexed index,
        string strategyId,
        address indexed tokenIn,
        address indexed tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        int256 pnlUsdt6,
        uint256 timestamp
    );
    event EquityCheckpoint(int256 equityUsdt6, uint256 timestamp);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    constructor() {
        owner = msg.sender;
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "zero owner");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    function logTrade(
        string calldata strategyId,
        address tokenIn,
        address tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        int256 pnlUsdt6
    ) external onlyOwner {
        uint256 index = tradeCount;
        tradeCount += 1;
        totalPnlUsdt6 += pnlUsdt6;
        emit TradeLogged(
            index,
            strategyId,
            tokenIn,
            tokenOut,
            amountIn,
            amountOut,
            pnlUsdt6,
            block.timestamp
        );
    }

    function checkpointEquity(int256 equityUsdt6) external onlyOwner {
        lastEquityUsdt6 = equityUsdt6;
        lastCheckpointAt = block.timestamp;
        emit EquityCheckpoint(equityUsdt6, block.timestamp);
    }
}
