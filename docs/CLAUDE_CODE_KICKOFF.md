```
Read CLAUDE.md, then all of docs/ (IMPLEMENTATION_PLAN, REPLAY_SPEC, CALIBRATION_SPEC first).
1. Inspect the repository (git status, tree) and report what exists.
2. Verify tools: forge --version must be v1.9.0 stable (else stop and tell me); node >=22; npm.
3. Execute Phase 0 ONLY: P0-T1, P0-T2, P0-T3 exactly as specified.
4. After installing v4-core@v4.0.0 run `git -C lib/v4-core rev-parse HEAD` and `grep -rn "struct SwapParams" lib/v4-core/src`; paste output. If SwapParams is not inside IPoolManager, STOP.
5. Copy the BUSL licence parameters verbatim from lib/v4-core/licenses/ into NOTICE.md, no legal interpretation.
6. Run forge build, forge test -vv, npm ci, npm test; paste the real summary lines.
7. Update TASKS.md (with evidence) and docs/DECISIONS.md (ADR-001 pins).
8. STOP. Report done items, outputs, deviations, risks, and propose P1-T1. Do not start Phase 1 without approval.
Never send transactions, never commit secrets, never invent signatures.
```
