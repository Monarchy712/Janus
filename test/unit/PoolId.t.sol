// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";

/// @notice U-02 (Solidity side): PoolKey -> PoolId must equal the TypeScript poolIdOf() value
///         pinned in cli/test/pool-validate.test.ts.
contract PoolIdTest is Test {
    using PoolIdLibrary for PoolKey;

    function test_toId_matchesTypeScript() public pure {
        PoolKey memory k = PoolKey({
            currency0: Currency.wrap(0x0555E30da8f98308EdB960aa94C0Db47230d2B9c),
            currency1: Currency.wrap(0x078D782b760474a361dDA0AF3839290b0EF57AD6),
            fee: 3000,
            tickSpacing: 60,
            hooks: IHooks(address(0))
        });
        assertEq(PoolId.unwrap(k.toId()), 0xbd0f3a7cf4cf5f48ebe850474c8c0012fa5fe893ab811a8b8743a52b83aa8939);
    }
}
