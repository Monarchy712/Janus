```bash
git clone <repo> && cd janus && forge install && forge build && npm ci
cp .env.example .env            # RPC_UNICHAIN (archive; debug optional) — never commit
npm run janus -- pool validate --chain unichain --pool <POOL_ID>
npm run janus -- tape build --chain unichain --pool <POOL_ID> --from <initBlock> --to <finalizedBlock>
npm run janus -- tape verify --tape tapes/<POOL_ID>
npm run janus -- checkpoints build --tape tapes/<POOL_ID> --every 500
npm run janus -- calibrate --tape tapes/<POOL_ID>   # JANUS_TAPE_DIR=… forge test --match-contract CalibrateTest -vv
npm run janus -- benchmark --config janus.config.json
npm run janus -- report --input reports/results.json --output reports/index.html
```

**Exit codes:** 0 ok, 1 usage error, 2 validation failed, 3 RPC lacks a needed capability, 4 calibration FAIL, 5 schema invalid.

**Config file.** `{tape, benchFrom, refPriceCsv|null, gasPriceWei, runs: [{id, hook, hookArgs, strategy, strategyArgs, budget0, budget1}]}`. The CLI passes each run to Foundry as `JANUS_RUN_JSON`. Hooks are deployed with `deployCodeTo`; strategies with `vm.deployCode`.

**Adding Janus to your own repo.** Run `forge install <org>/janus`, add the remapping `janus/=lib/janus/src/`, then write a test like this:

```solidity
contract MyJanus is JanusTest {
    function hookArtifact() internal pure override returns (string memory) { return "MyHook.sol:MyHook"; }
    function hookFlags() internal pure override returns (uint160) { return uint160(0x08C0); }
    function hookArgs() internal view override returns (bytes memory) { return abi.encode(manager, uint24(3000)); }
    function test_benchmark() public { _runBenchmark("tapes/sample", "StaticRange.sol:StaticRange", abi.encode(int24(600))); }
}
```

**Hook compatibility.**
- Supported: beforeSwap/afterSwap that need no hookData, beforeSwap fee overrides, liquidity gating by router allowlist, logic based on block time and number.
- Not supported: hookData or signatures, tx.origin-based logic, return-delta hooks, async settlement, dependencies on external protocols, proxies.
