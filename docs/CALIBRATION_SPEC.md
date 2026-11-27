**Pass criteria.** All four must hold. There are no tolerances, and every mismatch is reported field by field.
- Every Swap event classifies as something other than FAIL.
- Every other event replays without reverting.
- Every checkpoint matches exactly.
- Two runs produce the same raw-output hash.

**Comparator.**
- These fields must match exactly: poolId, amount0, amount1, sqrtPriceX96, liquidity, tick, fee.
- Sender rule: every historical sender maps to the background router. The local `sender` topic must equal `bgRouter`, and the original sender is recorded in the report.
- Raw log bytes are never compared, because the sender always differs.

**Swap direction.**
- zeroForOne if `a0 < 0 || a1 > 0`; oneForZero if `a0 > 0 || a1 < 0`.
- If both amounts are zero, infer direction from the price movement. If the price didn't move either, the result is FAIL(NO_MOVE_ZERO).
- Let `in` be the input amount (negative) and `out` the output amount (≥ 0).
- The non-binding limit is `L∞ = zeroForOne ? MIN_SQRT_PRICE+1 : MAX_SQRT_PRICE-1`.

**Classifier.** For each Swap, starting from the reconstructed pre-swap state:
1. **EXACT_IN.** Simulate with `amountSpecified = in` and limit `L∞`. If every compared field matches, classify EXACT_IN.
2. **EXACT_OUT.** If `out > 0`, simulate with `amountSpecified = out` and limit `L∞`. If every field matches, classify EXACT_OUT. If both step 1 and step 2 match, record AMBIGUOUS_IN_OUT and commit the EXACT_IN version; the resulting state is identical.
3. **LIMIT.**
   - Pre-condition: the recorded price `P_rec` lies strictly between the pre-swap price and `L∞` in the swap direction.
   - Simulate with `amountSpecified = 2·in − 1` (an amount that should not be exhausted) and limit `P_rec`.
   - Require that the swap ended exactly at `P_rec` without exhausting the amount, and that amounts, liquidity, tick and fee all match exactly.
   - Why this isn't circular: the price is pinned by the limit, but the token amounts needed to move from the pre-swap price to `P_rec` follow from the reconstructed liquidity. Any error in the state shows up as an amount mismatch, and the next swap checks `P_rec` again independently.
   - The earlier proposal to also require an "overshoot" by an unconstrained replay is dropped. Rounding on exact-input replays could make that check reject valid swaps; prove it before reinstating it.
4. **ZERO_MOVE.** Both amounts are zero but the price moved. Simulate with `amountSpecified = -1` and limit `P_rec`; require zero amounts and the same end state.
5. **FAIL.** Dump the pre-swap state, all trial results and the field differences, then halt.

**Commit step.** Re-run the winning call with `exec` under `vm.recordLogs()`, decode the emitted Swap log, and compare it again.

**Cost.** At most three simulations plus one commit per swap. Use simulate-and-revert rather than `vm.snapshotState`.

**Edge cases:**
- Swaps that ended at the MIN/MAX price cannot be reproduced with `L∞`. They are FAIL(BOUNDARY) and documented.
- Swaps with a protocol fee follow the same code path.
- Several swaps in one transaction, and just-in-time liquidity sequences, are replayed in log order with one unlock per event.

**Checkpoints compare:** all four slot0 fields, liquidity, both fee-growth globals, `getTickInfo` for every tick seen on the tape, tick-bitmap words, and a sample of positions.

**Trace validation (optional).**
- Sample: all LIMIT and ZERO_MOVE swaps (capped at 200), plus 100 EXACT swaps picked deterministically with `keccak(tapeHash, i)`.
- Call `debug_traceTransaction(tx, {tracer: "callTracer"})`. Match the k-th PoolManager call frame with the selector for `swap((address,address,uint24,int24,address),(bool,int256,uint160),bytes)` to the k-th Swap log in that transaction.
- Expected: EXACT_IN means `amountSpecified == in`; EXACT_OUT means `amountSpecified == out`; LIMIT means `sqrtPriceLimitX96 == P_rec`.
- A disagreement where the state still matches is informational, not a failure.
- Rule of three: zero disagreements in 100 random samples bounds the true disagreement rate below 3% at 95% confidence.
- If the RPC has no `debug_*` methods, skip this step with a warning.
