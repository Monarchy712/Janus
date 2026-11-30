# NOTICE

Janus's own code is released under the MIT licence. Janus depends on third-party code, listed below. This file records facts taken from the pinned sources; it is not legal advice.

## Uniswap v4-core (`lib/v4-core`, tag `v4.0.0`, commit `e50237c43811bd9b526eff40f26772152a42daba`)

Some v4-core files are licensed under the Business Source License 1.1. Full licence text: `lib/v4-core/licenses/BUSL_LICENSE` in a checkout with submodules (upstream: <https://github.com/Uniswap/v4-core/blob/v4.0.0/licenses/BUSL_LICENSE>). Other files reference `lib/v4-core/licenses/MIT_LICENSE` (upstream: <https://github.com/Uniswap/v4-core/blob/v4.0.0/licenses/MIT_LICENSE>).

The "Parameters" block of `lib/v4-core/licenses/BUSL_LICENSE`, quoted verbatim:

```
Parameters

Licensor:             Universal Navigation Inc.

Licensed Work:        Uniswap V4 Core
                      The Licensed Work is (c) 2023 Universal Navigation Inc.

Additional Use Grant: Any uses listed and defined at
                      v4-core-license-grants.uniswap.eth

Change Date:          The earlier of 2027-06-15 or a date specified at
                      v4-core-license-date.uniswap.eth

Change License:       MIT License
```

Janus compiles BUSL-licensed v4-core code only for local tests and does not deploy it.

### Per-file SPDX headers in `lib/v4-core/src` (from grep)

Command: `grep -rhoE "SPDX-License-Identifier: *[^ */]+" lib/v4-core/src | sort | uniq -c`

```
      8 SPDX-License-Identifier: BUSL-1.1
      1 SPDX-License-Identifier: GPL-3.0-or-later
     39 SPDX-License-Identifier: MIT
     35 SPDX-License-Identifier: UNLICENSED
```

Files whose header is not MIT:

| File | SPDX |
|---|---|
| `lib/v4-core/src/libraries/CurrencyDelta.sol` | BUSL-1.1 |
| `lib/v4-core/src/libraries/CurrencyReserves.sol` | BUSL-1.1 |
| `lib/v4-core/src/libraries/Lock.sol` | BUSL-1.1 |
| `lib/v4-core/src/libraries/NonzeroDeltaCount.sol` | BUSL-1.1 |
| `lib/v4-core/src/libraries/Pool.sol` | BUSL-1.1 |
| `lib/v4-core/src/libraries/Position.sol` | BUSL-1.1 |
| `lib/v4-core/src/PoolManager.sol` | BUSL-1.1 |
| `lib/v4-core/src/test/ActionsRouter.sol` | UNLICENSED |
| `lib/v4-core/src/test/BaseTestHooks.sol` | UNLICENSED |
| `lib/v4-core/src/test/CurrencyTest.sol` | UNLICENSED |
| `lib/v4-core/src/test/CustomCurveHook.sol` | UNLICENSED |
| `lib/v4-core/src/test/DeltaReturningHook.sol` | UNLICENSED |
| `lib/v4-core/src/test/DynamicFeesTestHook.sol` | UNLICENSED |
| `lib/v4-core/src/test/DynamicReturnFeeTestHook.sol` | UNLICENSED |
| `lib/v4-core/src/test/EmptyRevertContract.sol` | UNLICENSED |
| `lib/v4-core/src/test/EmptyTestHooks.sol` | UNLICENSED |
| `lib/v4-core/src/test/FeeTakingHook.sol` | UNLICENSED |
| `lib/v4-core/src/test/HooksTest.sol` | UNLICENSED |
| `lib/v4-core/src/test/LiquidityMathTest.sol` | UNLICENSED |
| `lib/v4-core/src/test/LPFeeTakingHook.sol` | UNLICENSED |
| `lib/v4-core/src/test/MockContract.sol` | UNLICENSED |
| `lib/v4-core/src/test/MockERC6909Claims.sol` | UNLICENSED |
| `lib/v4-core/src/test/MockHooks.sol` | UNLICENSED |
| `lib/v4-core/src/test/NativeERC20.sol` | GPL-3.0-or-later |
| `lib/v4-core/src/test/NoDelegateCallTest.sol` | UNLICENSED |
| `lib/v4-core/src/test/PoolClaimsTest.sol` | UNLICENSED |
| `lib/v4-core/src/test/PoolDonateTest.sol` | UNLICENSED |
| `lib/v4-core/src/test/PoolEmptyUnlockTest.sol` | UNLICENSED |
| `lib/v4-core/src/test/PoolModifyLiquidityTestNoChecks.sol` | UNLICENSED |
| `lib/v4-core/src/test/PoolModifyLiquidityTest.sol` | UNLICENSED |
| `lib/v4-core/src/test/PoolNestedActionsTest.sol` | UNLICENSED |
| `lib/v4-core/src/test/PoolSwapTest.sol` | UNLICENSED |
| `lib/v4-core/src/test/PoolTakeTest.sol` | UNLICENSED |
| `lib/v4-core/src/test/PoolTestBase.sol` | UNLICENSED |
| `lib/v4-core/src/test/ProtocolFeesImplementation.sol` | UNLICENSED |
| `lib/v4-core/src/test/ProxyPoolManager.sol` | BUSL-1.1 |
| `lib/v4-core/src/test/SkipCallsTestHook.sol` | UNLICENSED |
| `lib/v4-core/src/test/SqrtPriceMathEchidnaTest.sol` | UNLICENSED |
| `lib/v4-core/src/test/SwapRouterNoChecks.sol` | UNLICENSED |
| `lib/v4-core/src/test/TestERC20.sol` | UNLICENSED |
| `lib/v4-core/src/test/TestInvalidERC20.sol` | UNLICENSED |
| `lib/v4-core/src/test/TickMathEchidnaTest.sol` | UNLICENSED |
| `lib/v4-core/src/test/TickMathTest.sol` | UNLICENSED |
| `lib/v4-core/src/test/TickOverflowSafetyEchidnaTest.sol` | UNLICENSED |

Dependencies of v4-core used directly by Janus tests:

| File | SPDX |
|---|---|
| `lib/v4-core/lib/solmate/src/test/utils/mocks/MockERC20.sol` | AGPL-3.0-only |
| `lib/v4-core/test/utils/CurrencySettler.sol` | MIT |
| `lib/v4-core/test/utils/LiquidityAmounts.sol` | UNLICENSED |

Vendored solmate commit (submodule of v4-core): `4b47a19038b798b4a33d9749d25e570443520647`.

## forge-std (`lib/forge-std`, tag `v1.14.0`, commit `1801b0541f4fda118a10798fd3486bb7051c5dd6`)

See `lib/forge-std/LICENSE-MIT` and `lib/forge-std/LICENSE-APACHE`.
