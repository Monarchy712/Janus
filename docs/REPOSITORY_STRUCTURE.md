> **Original plan from the blueprint, not the current layout.** The actual layout is described in the README ("Repository"). Not built: `JanusTest.sol` (library packaging cut, ADR-002), a separate `Ledger.sol` (the Ledger lives in `src/StrategyRunner.sol`), `scripts/` (everything is in `cli/`, ADR-003 #35). Added since: `src/StrategyRunner.sol`, `src/mocks/`, `examples/hooks/`, `test/Benchmark.t.sol` (one run per forge process).

```
janus/  CLAUDE.md README.md NOTICE.md TASKS.md foundry.toml remappings.txt package.json tsconfig.json .env.example janus.config.json
  docs/     the 16 specs + DECISIONS.md
  src/      ReplayRouter.sol TapeReader.sol TapeReplay.sol Ledger.sol JanusTest.sol types/TapeEvent.sol libraries/LiquidityAmounts.sol
            hooks/{FixedFeeHook,CuratedRangeHook}.sol strategies/{IStrategy,StaticRange,BandRebalance}.sol
  test/     Calibrate.t.sol Benchmark.t.sol unit/*.t.sol invariant/ReplayInvariants.t.sol
  cli/      index.ts commands/*.ts lib/{rpc,logs,canonical,hash,abi,forge}.ts metrics/*.ts reports/{tearsheet,html}.ts test/*.test.ts
  scripts/  tape-build.ts validate-pool.ts checkpoints.ts   schemas/*.json   tapes/sample/ (≤5k events, CI)   reports/
  .github/workflows/ci.yml  (forge build; forge test --no-match-contract Benchmark; npm test; tape verify on sample)
```

The repo is one npm package plus one Foundry project, with no monorepo tooling.
