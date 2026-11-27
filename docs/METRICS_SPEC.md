**Inputs.** Raw per-block records exported from Foundry:
`{bn, ts, sqrtP, tick, poolLiq, posLower, posUpper, posLiq, amt0, amt1, idle0, idle1, fees0Cum, fees1Cum, rebalances, rebalanceGas, hookGasSwaps, reverts}`.
TypeScript computes with bigint at 1e18 fixed-point.

**Reference price.**
- Source: a user-supplied CSV of `(unixSeconds, price)`, hashed with sha256. Suggested: Binance BTCUSDT 1-minute closes, though availability and format at data.binance.vision must be checked first.
- Alignment: for each block, use the last row at or before the block timestamp.
- Conversion: `P = price · 10^dec1 / 10^dec0`, oriented by which token is currency0.
- Caveat: WBTC is not BTC and USDC is not USDT.
- With no CSV, LVR-type metrics fall back to the pool's own price and are labelled REANCHORING ("re-anchoring cost", not true LVR).

In the table, V = x·P + y, in token1 units.

| Metric | Definition | Label |
|---|---|---|
| LP fees | Fees collected plus uncollected `L · Δfg_inside / 2^128` | EXACT |
| Net LP PnL | Final position value + idle + fees − initial capital, valued at P_K | ESTIMATED |
| IL vs HODL | (x_0·P_K + y_0) − position value excluding fees at K | ESTIMATED |
| LVR_est | Σ x_{k−1}(P_k − P_{k−1}) − (V^{ex-fee}_K − V^{ex-fee}_0) | ESTIMATED |
| Markout_h | −(a0·P_{t+h} + a1) for h ∈ {1, 10, 60} blocks | ESTIMATED |
| Gas overhead | Gas with the candidate hook minus gas with FixedFeeHook, on the same swaps | EXACT (local EVM) |
| Rebalancing cost | Rebalance gas × a labelled gas price | ESTIMATED |
| Revert rate | Reverted events / total events, broken down by selector | EXACT |
| Time in range | Blocks where the position was in range / total blocks | EXACT |
| Missed fees | For out-of-range blocks: fee growth a same-width range centred on the price would have earned × L | ESTIMATED |

**Headline metric:** `Δ Hedged LP PnL vs FixedFeeHook baseline`, where hedged PnL = fees − LVR_est − gas − rebalancing cost.
- It is broken down into ΔFees, ΔLVR_est, ΔGas, ΔRebalance and ΔRevertRate.
- Why hedged: over a few days, raw PnL is mostly noise from price direction. This follows Milionis, Moallemi, Roughgarden & Zhang (arXiv:2208.06046).

**Worked example.** The position holds x = 0.1 WBTC and the price moves from 60,000 to 61,000.
- The HODL-style term is 0.1 × 1,000 = 100.
- The position's value excluding fees rose by 98.4.
- LVR for that step is 100 − 98.4 = 1.6 USDC.
- With 2.0 USDC of fees earned, hedged PnL is +0.4 USDC before gas.
