// Writes tapes/fixture: a tiny TypeScript-encoded tape used by the Solidity TapeReader test (P2-T2).
import { pad } from "viem";
import { writeTapeDir } from "../lib/tapefiles.js";
import { toTapeLine } from "../lib/tape.js";
import { fixtureLogs, ID } from "../test/fixtures.js";
import { KEY, PM, SV } from "../test/mockchain.js";

export const FIXTURE_CREATED_AT = "2026-11-27T00:00:00.000Z";

export function writeFixture(dir = "tapes/fixture") {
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
