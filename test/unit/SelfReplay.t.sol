// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IProtocolFees} from "v4-core/src/interfaces/IProtocolFees.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TapeReplay} from "../../src/TapeReplay.sol";
import {ReplayRouter} from "../../src/ReplayRouter.sol";
import {MockToken} from "../../src/mocks/MockToken.sol";
import {TapeEvent, TapeKind} from "../../src/types/TapeEvent.sol";
import {Checkpoint, TickRec, WordRec, PosRec} from "../../src/types/Checkpoint.sol";

/// @notice Engine correctness without RPC: a reference PoolManager produces real events (several LPs, exact-input
///         swaps, partial removal, donate, zero-delta poke, protocol fee, tick crossings). They are converted to a
///         tape and replayed on a fresh world; every swap must MATCH and the end-state checkpoint (slot0, liquidity,
///         fee growth, every tick, bitmap words, every position) must equal the reference (I-02, D-01 in miniature).
contract SelfReplayTest is TapeReplay {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    IPoolManager ref;
    ReplayRouter[3] lps;
    ReplayRouter sw;
    PoolKey rkey;
    bytes[] cps;
    TapeEvent[] tape;
    int24[] seenTicks;
    address[] posOwner;
    int24[] posL;
    int24[] posU;
    bytes32[] posSalt;

    address constant T0 = 0x0555E30da8f98308EdB960aa94C0Db47230d2B9c;
    address constant T1 = 0x078D782b760474a361dDA0AF3839290b0EF57AD6;
    uint64 constant TS0 = 1_730_748_359;

    function _checkpoint(uint256 k) internal view override returns (Checkpoint memory) {
        return abi.decode(cps[k], (Checkpoint));
    }

    function setUp() public {
        deployCodeTo("MockToken.sol:MockToken", abi.encode("WBTC", "WBTC", uint8(8)), T0);
        deployCodeTo("MockToken.sol:MockToken", abi.encode("USDC", "USDC", uint8(6)), T1);
        ref = IPoolManager(address(new PoolManager(address(this))));
        for (uint256 i; i < 3; ++i) lps[i] = new ReplayRouter(ref);
        sw = new ReplayRouter(ref);
        rkey = PoolKey(Currency.wrap(T0), Currency.wrap(T1), 3000, 60, IHooks(address(0)));
        ref.setProtocolFeeController(address(this));
    }

    // ---------------------------------------------------------------- reference world

    uint64 bn = 1000;
    uint32 txi;

    function _block() internal {
        bn += 1;
        txi = 0;
        vm.roll(bn);
        vm.warp(TS0 + bn);
    }

    function _lp(uint256 who, int24 tl, int24 tu, int256 ld, bytes32 salt) internal {
        ReplayRouter.Call memory c;
        c.op = ReplayRouter.Op.MODIFY;
        c.key = rkey;
        c.mlp = IPoolManager.ModifyLiquidityParams(tl, tu, ld, salt);
        vm.recordLogs();
        lps[who].exec(c);
        _collect();
        seenTicks.push(tl);
        seenTicks.push(tu);
        posOwner.push(address(lps[who]));
        posL.push(tl);
        posU.push(tu);
        posSalt.push(salt);
    }

    function _swapIn(bool zf1, int256 amtIn) internal {
        ReplayRouter.Call memory c;
        c.op = ReplayRouter.Op.SWAP;
        c.key = rkey;
        c.sp = IPoolManager.SwapParams(zf1, -amtIn, zf1 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1);
        vm.recordLogs();
        sw.exec(c);
        _collect();
    }

    function _donateRef(uint256 a, uint256 b) internal {
        ReplayRouter.Call memory c;
        c.op = ReplayRouter.Op.DONATE;
        c.key = rkey;
        c.d0 = a;
        c.d1 = b;
        vm.recordLogs();
        sw.exec(c);
        _collect();
    }

    /// convert this transaction's PoolManager logs into tape events
    function _collect() internal {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint32 li;
        for (uint256 i; i < logs.length; ++i) {
            Vm.Log memory l = logs[i];
            if (l.emitter != address(ref)) continue;
            TapeEvent memory e;
            e.blockNumber = bn;
            e.timestamp = TS0 + bn;
            e.txIndex = txi;
            e.logIndex = li++;
            bytes32 t0 = l.topics[0];
            if (t0 == IPoolManager.Initialize.selector) {
                e.kind = TapeKind.INIT;
                (e.fee,,, e.sqrtPriceX96, e.tick) = abi.decode(l.data, (uint24, int24, address, uint160, int24));
            } else if (t0 == IPoolManager.ModifyLiquidity.selector) {
                e.kind = TapeKind.MODIFY;
                e.sender = address(uint160(uint256(l.topics[2])));
                (e.tickLower, e.tickUpper, e.liquidityDelta, e.salt) = abi.decode(l.data, (int24, int24, int256, bytes32));
            } else if (t0 == IPoolManager.Swap.selector) {
                e.kind = TapeKind.SWAP;
                e.sender = address(uint160(uint256(l.topics[2])));
                (e.amount0, e.amount1, e.sqrtPriceX96, e.liquidity, e.tick, e.fee) =
                    abi.decode(l.data, (int128, int128, uint160, uint128, int24, uint24));
            } else if (t0 == IPoolManager.Donate.selector) {
                e.kind = TapeKind.DONATE;
                e.sender = address(uint160(uint256(l.topics[2])));
                (e.donate0, e.donate1) = abi.decode(l.data, (uint256, uint256));
            } else if (t0 == IProtocolFees.ProtocolFeeUpdated.selector) {
                e.kind = TapeKind.PFEE;
                e.protocolFee = abi.decode(l.data, (uint24));
            } else {
                continue;
            }
            tape.push(e);
        }
        txi++;
    }

    function _buildReference() internal {
        _block();
        vm.recordLogs();
        ref.initialize(rkey, TickMath.getSqrtPriceAtTick(69_720));
        _collect();
        _lp(0, 69_000, 70_440, 1e12, bytes32(uint256(1)));
        _lp(1, 69_600, 69_840, 4e11, bytes32(uint256(7)));
        _lp(1, 69_600, 69_840, 1e11, bytes32(uint256(8))); // same owner+range, different salt
        _block();
        _swapIn(true, 3e5);
        _swapIn(false, 2e8);
        _swapIn(true, 2e6); // crosses ticks
        _block();
        _lp(2, 69_840, 71_040, 7e11, bytes32(0));
        _swapIn(false, 9e8);
        _donateRef(1_000, 50_000);
        _block();
        ref.setProtocolFee(rkey, (200 << 12) | 300);
        vm.recordLogs();
        ref.setProtocolFee(rkey, (100 << 12) | 250);
        _collect();
        _swapIn(true, 5e6);
        _swapIn(false, 1e9);
        _lp(0, 69_000, 70_440, -4e11, bytes32(uint256(1))); // partial removal (collects fees)
        _lp(1, 69_600, 69_840, 0, bytes32(uint256(7))); // zero-delta poke
        _block();
        _swapIn(true, 7e5);
    }

    function _referenceCheckpoint() internal view returns (Checkpoint memory cp) {
        PoolId id = rkey.toId();
        cp.blockNumber = bn;
        cp.afterEventIndex = uint64(tape.length - 1);
        (cp.sqrtPriceX96, cp.tick, cp.protocolFee, cp.lpFee) = ref.getSlot0(id);
        cp.liquidity = ref.getLiquidity(id);
        (cp.feeGrowthGlobal0X128, cp.feeGrowthGlobal1X128) = ref.getFeeGrowthGlobals(id);
        cp.ticks = new TickRec[](seenTicks.length);
        cp.words = new WordRec[](seenTicks.length);
        for (uint256 i; i < seenTicks.length; ++i) {
            int24 t = seenTicks[i];
            cp.ticks[i].tick = t;
            (cp.ticks[i].liquidityGross, cp.ticks[i].liquidityNet, cp.ticks[i].feeGrowthOutside0X128, cp.ticks[i].feeGrowthOutside1X128) =
                ref.getTickInfo(id, t);
            int24 c = t / 60;
            if (t < 0 && t % 60 != 0) c--;
            cp.words[i].word = int16(c >> 8);
            cp.words[i].bitmap = ref.getTickBitmap(id, cp.words[i].word);
        }
        cp.positions = new PosRec[](posOwner.length);
        for (uint256 i; i < posOwner.length; ++i) {
            PosRec memory p = cp.positions[i];
            (p.owner, p.tickLower, p.tickUpper, p.salt) = (posOwner[i], posL[i], posU[i], posSalt[i]);
            (p.liquidity, p.feeGrowthInside0LastX128, p.feeGrowthInside1LastX128) =
                ref.getPositionInfo(id, p.owner, p.tickLower, p.tickUpper, p.salt);
        }
    }

    function _meta() internal view returns (TapeMeta memory m) {
        m.key = rkey;
        m.poolId = PoolId.unwrap(rkey.toId());
        m.tokens = [T0, T1];
        m.decimals = [uint8(8), uint8(6)];
        m.symbols = ["WBTC", "USDC"];
    }

    /// I-02 (+ D-01 in miniature): naive exact-input replay of exact-input history reproduces everything.
    function test_I02_selfReplay_matchesReferenceCheckpoint() public {
        _buildReference();
        Checkpoint memory cp = _referenceCheckpoint();
        assertGt(cp.liquidity, 0);
        assertGt(cp.feeGrowthGlobal0X128, 0);
        assertGt(cp.protocolFee, 0);
        cps.push(abi.encode(cp));
        cpBlocks.push(cp.blockNumber);

        _setUpWorldWith(_meta());
        Stats memory s = _replayEvents(tape);
        assertEq(s.events, tape.length);
        assertEq(s.swaps, 7);
        assertEq(s.swapMatch, s.swaps, "every exact-input swap matches");
        assertEq(s.modifyFail + s.donateFail + s.pfeeFail + s.initFail, 0);
        assertEq(s.settleViolations, 0, "V-01");
        assertEq(s.checkpoints, 1);
        assertEq(s.checkpointFieldMismatches, 0, "I-02: slot0, liquidity, fee growth, ticks, bitmap, positions");
    }

    /// The comparison is not vacuous: a perturbed checkpoint is detected.
    function test_checkpoint_detectsMismatch() public {
        _buildReference();
        Checkpoint memory cp = _referenceCheckpoint();
        cp.positions[0].liquidity += 1;
        cp.feeGrowthGlobal1X128 += 1;
        cps.push(abi.encode(cp));
        cpBlocks.push(cp.blockNumber);
        _setUpWorldWith(_meta());
        Stats memory s = _replayEvents(tape);
        assertEq(s.checkpointMismatches, 1);
        assertEq(s.checkpointFieldMismatches, 2);
    }

    /// A tape whose swap disagrees with the pool state is reported by its first differing field.
    /// (Perturbing a swap's input instead makes the naive replay diverge and cascade — expected in Phase 2.)
    function test_naive_reportsFirstDifferingField() public {
        _buildReference();
        // the last event is a zeroForOne exact-input swap; perturb its OUTPUT so the replayed input is unchanged
        TapeEvent storage last = tape[tape.length - 1];
        assertEq(last.kind, TapeKind.SWAP);
        assertLt(last.amount0, 0);
        last.amount1 += 1;
        _setUpWorldWith(_meta());
        Stats memory s = _replayEvents(tape);
        assertEq(s.fail, 1);
        assertEq(s.swapByCode[F_AMOUNT1], 1, "first differing field is amount1");
    }
}
