**What Janus is.** A Foundry library plus a TypeScript CLI. It rebuilds a real hookless Uniswap v4 pool from its on-chain events, proves the rebuild is exact, then benchmarks hooks and LP strategies on a dynamic-fee twin pool using the same event tape.

**What Janus is not.** It is not a SaaS, a fork-replay tool, a simulator for arbitrary hooks, or anything that sends transactions.

**Architectural constraints.** Change these only with an ADR:
1. v4-core is pinned at `v4.0.0`. Use the `IPoolManager.*Params` types.
2. A fresh PoolManager, with mock tokens at the original token addresses.
3. One unlock per event, in (block, tx index, log index) order.
4. Background positions use the namespaced salt; strategies use a separate router.
5. Swaps go through the CALIBRATION_SPEC classifier. No tolerances.
6. Hooks use mask 0x08C0, are placed with `deployCodeTo`, and run on dynamic-fee twin keys.
7. Strategies run once per block, after that block's events, and never see future data.
8. Metrics are computed in TypeScript with bigint, and every estimate carries a label.

**Conventions.**
- Solidity 0.8.26, custom errors, `forge fmt`. Test names: `test_*`, `testFuzz_*`, `invariant_*`.
- TypeScript: strict mode, ESM, bigint for chain values, decimal strings in JSON.
- Fail loudly with the documented exit codes, and log JSON lines to stderr.

**Testing requirements.**
- After changing Solidity, run `forge build && forge test --match-path <area> -vv`, then `forge test --no-match-contract Benchmark`.
- After changing TypeScript, run `npm run lint && npm test`.
- Never claim tests pass without pasting the command and its summary line. If a test cannot run, say so.

**Workflow.**
1. Read the existing code and the relevant `lib/` sources before editing.
2. Work on one TASKS.md item at a time.
3. Don't refactor unrelated code.
4. Write tests alongside the code.
5. Run tests after each meaningful change.
6. Explain failures with evidence.
7. Update the docs you affected.
8. Tick TASKS.md with evidence.
9. Record architectural decisions as ADRs.
10. Never invent an API or function signature. Grep `lib/v4-core`, `lib/forge-std/src/Vm.sol` or viem's types first, and cite file and line.

**Safety.**
- No transactions on any network, no real funds, no private keys anywhere.
- RPC access is read-only, configured through an uncommitted `.env`.
- No deployments and no new external services.
- Never assume pool metadata. Use only what validate-pool output shows.

**Milestones.** Stop at the end of every phase. Report what was done, the commands run and their outputs, open risks and the proposed next task, then wait for approval.
