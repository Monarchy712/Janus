# Demo script (3 minutes)

Prepare beforehand (not shown live): a terminal in the repo root with `forge build` and `npm ci` done, and
`reports/index.html` open in a browser tab. Every command below finishes in seconds; no RPC is needed.

| Time | Step | Run / show | Point at | Say (one line) |
|---|---|---|---|---|
| 0:00 | 1. The problem | README top | the tagline | "Hook authors ship without knowing how their hook would have done on real flow — simulators use made-up prices, and fork replays can't swap the hook in." |
| 0:20 | 2. Real pool, real tape | `cat tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0/meta.json \| head -40` then `npm run janus -- tape verify --tape tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0` | `poolKey`, `events` (7,478 swaps), `tapeHash`; `"ok": true` | "This is the full history of a real hookless Uniswap v4 pool on Unichain — every event since Initialize, every block hash checked, verifiable offline." |
| 0:45 | 3. Calibration | `npm run janus -- calibrate --tape tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0` | `modeHistogram` (EXACT_IN 6,673, EXACT_OUT 805, FAIL 0), `checkpointMismatches: 0`, `rawHash` | "We rebuild the pool on a fresh PoolManager and reproduce all 7,478 swaps and 15 on-chain state checkpoints exactly — no tolerances." |
| 1:10 | 4. FixedFeeHook equivalence | `forge test --match-contract TwinTest -vv` | "swaps identical to history: 7478", twin rawHash = calibration rawHash, different PoolId | "Now a dynamic-fee twin pool with a hook that charges the historical fee: identical to history, so any difference later comes from the hook, not the harness." |
| 1:30 | 5. CuratedRangeHook vs baseline | browser: report → labels banner, Prices chart (withdrawal marker), Headline, "Where LVR comes from" | +11.95 UNI for curated-static; the pre/post split (−0.01 vs +11.97); arbitrage = most of the LVR | "The volatility fee earns LPs more fees than it costs them in LVR — but almost all of it comes after a 91% liquidity withdrawal, so we report both regimes." |
| 2:10 | 6. Bring your own hook | `sed -n '/"step-static"/,/}$/p' janus.config.json` and `head -25 examples/hooks/StepFeeHook.sol`; then `npm run janus -- benchmark --skip-forge` | the config block (artifact, flags, `$manager`); step-static row in the report (+0.97 UNI); the printed canonical hash | "A new hook is one Solidity file and one config entry — no Janus code changes — and every result is bound to a reproducible tearsheet hash, 0xfeeb…92e6." |
| 2:40 | 7. Limitations | README "Assumptions and limitations" | the first four bullets | "Order flow is fixed, an arbitrageur re-anchors the price, and LVR is measured against the historical pool price — so these are counterfactuals with labels, not forecasts." |

If time allows, run the full `npm run janus -- benchmark --config janus.config.json` (about 25 s) instead of
`--skip-forge`: it prints the same canonical hash, `0xfeebe6ff91474ae5ee107550bcfaa8c47559f5cd26cad4aa8cb4d55006de92e6`,
as `reports/tearsheet.json` — the hash binds the code, so it does not depend on the commit or the machine.

## Screenshots worth taking

1. The terminal after `calibrate`: mode histogram with FAIL 0, 15 checkpoints, 0 mismatches.
2. The terminal after `TwinTest -vv`: 7,478 identical swaps and the matching raw hashes.
3. The report's top: labels banner plus the twin-vs-historical price chart with the withdrawal marker.
4. The report's "Headline" and "Where LVR comes from" sections (Δ hedged PnL bars and the arbitrage identity table).
