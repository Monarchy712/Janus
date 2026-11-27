| Test ID | Scenario | Expected result | Failure condition | Priority |
|---|---|---|---|---|
| U-01 | Decode all 5 event types (TS and Solidity) | Matches fixtures | Any mismatch | P0 |
| U-02 | PoolKey → PoolId, TS vs Solidity `toId` | Equals the on-chain id | Differs | P0 |
| U-03 | Swap sign convention | Input < 0, output > 0 | Reversed | P0 |
| U-04 | Fuzz the namespaced salt | No collisions | Any collision | P0 |
| U-05 | Fuzz router settlement | Never reverts with CurrencyNotSettled | Reverts | P0 |
| U-06 | Tape hash stability | Same hash every run | Differs | P0 |
| U-07 | Mask 0x08C0 with validateHookPermissions | Passes only at the flag address | Otherwise | P0 |
| U-08 | Range alignment with negative ticks | Bounds are multiples of tick spacing | Misaligned | P1 |
| U-09 | Metrics on hand-computed fixtures | Exact bigint matches | Differs | P1 |
| U-10 | Tearsheet hash sensitivity | Changes whenever any bound hash changes | Doesn't change | P1 |
| I-01 | Initialize with mocks at original addresses | PoolId and tick match | Differ | P0 |
| I-02 | Liquidity replay up to a checkpoint | Ticks, bitmap and positions match | Any differ | P0 |
| I-03 | Full swap replay | Zero FAILs | One or more FAILs | P0 |
| I-04 | Donate replay | Fields and fee growth match | Differ | P1 |
| I-05 | ProtocolFeeUpdated replay (synthetic fixture if the pool has none) | slot0 and Swap `fee` field match | Differ | P1 |
| I-06 | StateView comparison at every checkpoint | Zero mismatches | Any mismatch | P0 |
| I-07 | FixedFeeHook twin vs hookless run | Identical swaps and fee growth | Any difference | P0 |
| I-08 | CuratedRangeHook run | Fee stays within [min, max]; events emitted | Reverts | P1 |
| I-09 | StaticRange vs BandRebalance | Separate, independent ledgers | Cross-contamination | P1 |
| V-01 | No unsettled deltas after any event | NonzeroDeltaCount is 0 | Not 0 | P0 |
| V-02 | Strategy budget respected; idle never negative | Holds | Violated | P0 |
| V-03 | Background liquidity kept separate | Holds | Violated | P0 |
| V-04 | No future information | Strategy called only after its block's events | Otherwise | P0 |
| D-01 | Original pool vs hookless replay | All exact fields match | Differ | P0 |
| D-02 | Hookless vs FixedFeeHook twin | Only PoolId, hook address and gas differ | Anything else differs | P0 |
| R-01 | Run the same benchmark twice | Identical canonical tearsheet hash | Differs | P0 |
| P-01..04 | 100 / 1k / 2k / 10k swaps, timed with `/usr/bin/time -v` | Recorded; 2k swaps under 10 minutes | Out of memory or timeout | P1 |
| T-01 | Trace-validation sample | Disagreements reported | RPC lacks debug → skipped with warning | P2 |
| E-01 | Clean clone plus CI | Green | Red | P0 |
