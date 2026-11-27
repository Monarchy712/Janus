| Component | Role | Pin | Install / notes |
|---|---|---|---|
| Foundry | build and test | v1.9.0 | `foundryup --install v1.9.0`; record `forge --version` in the tearsheet |
| Solidity | contracts | 0.8.26 | Matches PoolManager at v4.0.0 |
| forge-std | Test / Vm | v1.14.0 | `forge install foundry-rs/forge-std@v1.14.0`. Check every cheatcode name in `lib/forge-std/src/Vm.sol` before use (`deployCodeTo`, `readFileBinary`, `snapshotState`, `recordLogs`, `writeLine`, `envOr`) |
| v4-core | PoolManager, libraries, test utilities | `v4.0.0` | `forge install Uniswap/v4-core@v4.0.0`. Licence is per file: BUSL for PoolManager.sol, Pool.sol, Position.sol; MIT elsewhere |
| solmate MockERC20 | mock tokens | whatever commit v4-core vendors | `lib/v4-core/lib/solmate`; read its licence header |
| v4-periphery / OZ uniswap-hooks | not Solidity dependencies | — | StateView ABI is vendored in `cli/lib/abi.ts` |
| Node.js | runtime | 22 LTS | set in the `engines` field |
| TypeScript, tsx, vitest, commander, ajv | CLI | exact versions in the lockfile | `npm ci` |
| viem | RPC and ABI | 2.57.20 | Confirm the `unichain` / `base` chain exports when installing |
| Charts | HTML report | inline SVG | No dependency, deterministic output |
| CI | GitHub Actions | `foundry-rs/foundry-toolchain` at v1.9.0 | No RPC secrets in CI; tests use the committed sample tape |

**Licensing.** This section states facts, not legal advice. NOTICE.md quotes `lib/v4-core/licenses/BUSL_LICENSE` word for word. Janus compiles the BUSL-licensed code only for local tests and never deploys it. Janus's own code ships under MIT.
