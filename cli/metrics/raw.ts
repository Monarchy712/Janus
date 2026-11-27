import { readFileSync } from "node:fs";

/** Header line of a raw export (StrategyRunner._openRaw). */
export interface RawHeader {
  type: "header";
  schema: string;
  tape: string;
  runId: string;
  hook: string;
  strategy: string;
  benchFrom: string;
  budgetBps: string;
  budget0: string;
  budget1: string;
  bandLower: string;
  bandUpper: string;
  labels: { counterfactual: boolean; orderFlowFixed: boolean; anchored: boolean; backgroundLiquidityExogenous: boolean; referencePriceEndogenous: boolean };
}

/** One per-block record; every integer is a bigint. `p18` = historical price (token1 per token0) × 1e18. */
export interface Rec {
  bn: bigint;
  sqrtP: bigint;
  tick: bigint;
  poolLiq: bigint;
  posLiq: bigint;
  amt0: bigint;
  amt1: bigint;
  idle0: bigint;
  idle1: bigint;
  fees0Cum: bigint;
  fees1Cum: bigint;
  unc0: bigint;
  unc1: bigint;
  inRange: boolean;
  rebalances: bigint;
  rebalanceGas: bigint;
  hookGasSwaps: bigint;
  reverts: bigint;
  arbA0: bigint;
  arbA1: bigint;
  arbProfit: bigint;
  histSqrtP: bigint;
  fg0: bigint;
  fg1: bigint;
  p18: bigint;
  stratPre0: bigint; // strategy position amounts after the block's historical events, before arbitrage
  stratPre1: bigint;
  stratPost0: bigint; // after arbitrage, before the strategy step
  stratPost1: bigint;
  arbDH0: bigint; // all LPs' ex-fee holdings change from the arb trade
  arbDH1: bigint;
  arbDF0: bigint; // all LPs' owed-fee change from the arb trade
  arbDF1: bigint;
  arbDust0: bigint; // a + ΔH + ΔF (pool rounding)
  arbDust1: bigint;
  arbLpN: bigint;
  arbFeeAmount: bigint;
  arbPF0: bigint; // ADR-026: protocol share of the arb's fee per token (raw field only on protocol-fee tapes; else 0)
  arbPF1: bigint;
}

export const E18 = 10n ** 18n;
const Q192 = 1n << 192n;

/** P (token1 per token0) × 1e18 from a sqrt price in Q64.96, rounded down. */
export function priceE18(sqrtP: bigint): bigint {
  return (sqrtP * sqrtP * E18) / Q192;
}

export function readRaw(path: string): { header: RawHeader; recs: Rec[] } {
  const lines = readFileSync(path, "utf8").replace(/\n$/, "").split("\n");
  const header = JSON.parse(lines[0] ?? "{}") as RawHeader;
  if (header.type !== "header") throw new Error(`${path}: first line is not a header`);
  const recs = lines.slice(1).map((l) => {
    const o = JSON.parse(l) as Record<string, string | boolean>;
    const b = (k: string) => BigInt(o[k] as string);
    const opt = (k: string) => (o[k] === undefined ? 0n : b(k));
    const histSqrtP = b("histSqrtP");
    return {
      bn: b("bn"), sqrtP: b("sqrtP"), tick: b("tick"), poolLiq: b("poolLiq"), posLiq: b("posLiq"), amt0: b("amt0"), amt1: b("amt1"),
      idle0: b("idle0"), idle1: b("idle1"), fees0Cum: b("fees0Cum"), fees1Cum: b("fees1Cum"), unc0: b("feesUncollected0"),
      unc1: b("feesUncollected1"), inRange: o["inRange"] === true, rebalances: b("rebalances"), rebalanceGas: b("rebalanceGas"),
      hookGasSwaps: b("hookGasSwaps"), reverts: b("reverts"), arbA0: b("arbA0"), arbA1: b("arbA1"), arbProfit: b("arbProfit"),
      histSqrtP, fg0: b("fg0"), fg1: b("fg1"), p18: priceE18(histSqrtP),
      stratPre0: b("stratPreArb0"), stratPre1: b("stratPreArb1"), stratPost0: b("stratPostArb0"), stratPost1: b("stratPostArb1"),
      arbDH0: b("arbLpDH0"), arbDH1: b("arbLpDH1"), arbDF0: b("arbLpDF0"), arbDF1: b("arbLpDF1"), arbDust0: b("arbDust0"),
      arbDust1: b("arbDust1"), arbLpN: b("arbLpPositions"), arbFeeAmount: b("arbFeeAmount"),
      arbPF0: opt("arbProtocolFee0"), arbPF1: opt("arbProtocolFee1"),
    };
  });
  return { header, recs };
}
