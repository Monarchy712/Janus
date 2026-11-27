// Writes tapes/fixture: a tiny TypeScript-encoded tape used by the Solidity TapeReader test (P2-T2).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pad } from "viem";
import { encodeCheckpoint } from "../commands/checkpoints.js";
import { writeTapeDir } from "../lib/tapefiles.js";
import { toTapeLine } from "../lib/tape.js";
import { fixtureLogs, ID } from "../test/fixtures.js";
import { KEY, PM, SV } from "../test/mockchain.js";

export const FIXTURE_CREATED_AT = "2026-11-27T00:00:00.000Z";

/** A synthetic checkpoint (negative ticks/words, int128 net) to cross-check TS encoding against src/types/Checkpoint.sol. */
export const SAMPLE_CHECKPOINT = {
  block: "104", afterEventIndex: "7",
  slot0: { sqrtPriceX96: "2587650330974814143950190292037", tick: "-69726", protocolFee: "409650", lpFee: "3000" },
  liquidity: "1000000000000000000", fg0: "340282366920938463463374607431768211455", fg1: "12345",
  ticks: [{ tick: "-887220", liquidityGross: "10", liquidityNet: "-10", feeGrowthOutside0X128: "1", feeGrowthOutside1X128: "2" }],
  bitmap: [{ word: "-58", bitmap: "115792089237316195423570985008687907853269984665640564039457584007913129639935" }],
  positions: [{ owner: "0x4529a01c7a0410167c5740c487a8de60232617bf" as const, tickLower: "-60", tickUpper: "120", salt: pad("0x2a"), liquidity: "7", feeGrowthInside0LastX128: "8", feeGrowthInside1LastX128: "9" }],
};

export function writeFixture(dir = "tapes/fixture") {
  writeFileSync(join(dir, "checkpoint-sample.bin"), Buffer.from(encodeCheckpoint(SAMPLE_CHECKPOINT).slice(2), "hex"));
  const events = fixtureLogs().map((l) => toTapeLine(l));
  return writeTapeDir(
    dir,
    events,
    {
      chainId: 130,
      poolManager: PM,
      stateView: SV,
      poolId: ID,
      poolKey: KEY,
      tokens: [
        { address: KEY.currency0, decimals: 8, symbol: "WBTC" },
        { address: KEY.currency1, decimals: 6, symbol: "USDC" },
      ],
      fromBlock: 100n,
      toBlock: 200n,
      fromBlockHash: pad("0x02bd"),
      toBlockHash: pad("0x0579"),
      extra: { note: "synthetic fixture from cli/test/fixtures.ts; not chain data" },
    },
    FIXTURE_CREATED_AT,
  );
}

if (process.argv[1]?.endsWith("make-fixture.ts")) {
  const m = writeFixture();
  console.log(`tapes/fixture written: ${m.events.total} events, tapeHash ${m.tapeHash}`);
}
