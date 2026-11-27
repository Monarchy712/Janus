// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {TapeReplay} from "../../src/TapeReplay.sol";
import {MockToken} from "../../src/mocks/MockToken.sol";

/// @notice Replay of the TypeScript fixture (tapes/fixture). Its swap amounts are synthetic, so only
///         mechanics are asserted here; correctness of the replay engine is in SelfReplay.t.sol.
contract TapeReplayFixtureTest is TapeReplay {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    function setUp() public {
        _setUpWorld("tapes/fixture");
        naive = true; // synthetic amounts: mechanics only (the classifier would halt at the first swap)
    }

    /// I-01: mocks at the original token addresses; PoolId and initial tick match the tape.
    function test_I01_initialize_mocksAtOriginalAddresses() public {
        TapeMeta memory m = _loadMeta("tapes/fixture");
        assertEq(Currency.unwrap(key.currency0), m.tokens[0]);
        assertGt(m.tokens[0].code.length, 0, "mock deployed at original address");
        assertEq(MockToken(m.tokens[0]).decimals(), 8);
        assertEq(MockToken(m.tokens[1]).symbol(), "USDC");
        assertEq(PoolId.unwrap(key.toId()), m.poolId);
        Stats memory s = _replayAll(Mode.CALIBRATE);
        assertEq(s.initFail, 0, "initialize tick matches");
        (, int24 tick0,,) = manager.getSlot0(poolId);
        assertTrue(tick0 != 0);
        assertEq(s.events, 8);
        assertEq(s.swaps, 2);
        assertEq(s.pfee, 1);
        assertEq(s.pfeeFail, 0);
        assertEq(s.donateFail, 0);
        // the fixture removes liquidity from, then pokes, a position that never existed: both must FAIL
        assertEq(s.modify, 3);
        assertEq(s.modifyFail, 2);
        assertEq(s.settleViolations, 0, "V-01");
        (,, uint24 pf,) = manager.getSlot0(poolId);
        assertEq(pf, (100 << 12) | 50, "protocol fee replayed");
    }

    /// U-04: namespaced salts never collide for distinct (sender, salt) pairs, and namespaces are disjoint.
    function testFuzz_U04_nsSalt(address s1, bytes32 a, address s2, bytes32 b) public pure {
        vm.assume(s1 != s2 || a != b);
        assertTrue(nsSaltBg(s1, a) != nsSaltBg(s2, b));
        assertTrue(nsSaltBg(s1, a) != nsSaltSt(s1, uint256(a)));
    }

    function test_deterministic_rawHash() public {
        bytes32 h1 = _replayAll(Mode.CALIBRATE).rawHash;
        _resetWorld();
        assertEq(_replayAll(Mode.CALIBRATE).rawHash, h1);
    }
}
