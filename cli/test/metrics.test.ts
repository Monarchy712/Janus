import { describe, expect, it } from "vitest";
import { arbIdentity, computeSegment, headline, val } from "../metrics/compute.js";
import { E18, priceE18, type Rec } from "../metrics/raw.js";

const z = 0n;
function rec(o: Partial<Rec>): Rec {
  const r: Rec = {
    bn: 0n, sqrtP: z, tick: z, poolLiq: z, posLiq: 1n, amt0: z, amt1: z, idle0: z, idle1: z, fees0Cum: z, fees1Cum: z, unc0: z,
    unc1: z, inRange: true, rebalances: z, rebalanceGas: z, hookGasSwaps: z, reverts: z, arbA0: z, arbA1: z, arbProfit: z,
    histSqrtP: z, fg0: z, fg1: z, p18: z, stratPre0: z, stratPre1: z, stratPost0: z, stratPost1: z, arbDH0: z, arbDH1: z,
    arbDF0: z, arbDF1: z, arbDust0: z, arbDust1: z, arbLpN: z, arbFeeAmount: z, arbPF0: z, arbPF1: z, ...o,
  };
  // no arbitrage unless stated: the strategy's pre/post-arb amounts are its end-of-block amounts
  if (o.stratPre0 === undefined) [r.stratPre0, r.stratPre1] = [r.amt0, r.amt1];
  if (o.stratPost0 === undefined) [r.stratPost0, r.stratPost1] = [r.stratPre0, r.stratPre1];
  return r;
}
const opts = { from: 0n, to: 10n, budget0: 0n, budget1: 0n, gasPriceWei: 1n, isFullWindow: true };
const D = (x: number) => BigInt(Math.round(x * 1e6)) * 10n ** 12n; // decimal → 1e18 fixed point (exact for these)

describe("U-09 metrics on hand-computed fixtures", () => {
  /** METRICS_SPEC worked example: x = 0.1, price 60,000 → 61,000, position value ex-fee +98.4, fees 2.0 → LVR 1.6, hedged +0.4 */
  it("reproduces the worked example", () => {
    const r0 = rec({ bn: 1n, amt0: D(0.1), amt1: 0n, p18: D(60_000) });
    const r1 = rec({ bn: 2n, amt0: D(0.09), amt1: D(608.4), idle1: D(2), fees1Cum: D(2), p18: D(61_000) });
    const mt = computeSegment([r0, r1], { ...opts, budget0: D(0.1) });
    expect(mt["lvrProxy"]?.value).toBe(D(1.6).toString());
    expect(mt["lpFeesValue"]?.value).toBe(D(2).toString());
    expect(mt["hedgedLpPnl"]?.value).toBe(D(0.4).toString());
    expect(mt["lvrProxy"]?.label).toBe("REANCHORING");
    // HODL 0.1·61,000 = 6,100 vs ex-fee position 6,098.4 → IL 1.6; net PnL = 6,098.4 + 2 − 6,100 = 0.4
    expect(mt["ilVsHodl"]?.value).toBe(D(1.6).toString());
    expect(mt["netLpPnl"]?.value).toBe(D(0.4).toString());
    // decomposition: no arbitrage and no strategy step, so the whole LVR comes from historical trades
    expect(mt["lvrFromHistoricalTrades"]?.value).toBe(D(1.6).toString());
    expect(mt["lvrFromArbitrage"]?.value).toBe("0");
    expect(mt["lvrDecompositionResidual"]?.value).toBe("0");
  });

  it("attributes an arbitrage trade's inventory change to lvrFromArbitrage", () => {
    // block 2: historical trades move the position from 0.1 to 0.095 token0; the arbitrage then moves it to 0.09
    const r0 = rec({ bn: 1n, amt0: D(0.1), amt1: 0n, p18: D(60_000) });
    const r1 = rec({ bn: 2n, amt0: D(0.09), amt1: D(608.4), stratPre0: D(0.095), stratPre1: D(303.2), stratPost0: D(0.09), stratPost1: D(608.4), p18: D(61_000) });
    const mt = computeSegment([r0, r1], { ...opts, budget0: D(0.1) });
    // hist: −(−0.005·61,000 + 303.2) = 1.8 ; arb: −(−0.005·61,000 + 305.2) = −0.2 ; total 1.6 = the LVR proxy
    expect(mt["lvrFromHistoricalTrades"]?.value).toBe(D(1.8).toString());
    expect(mt["lvrFromArbitrage"]?.value).toBe((-D(0.2)).toString());
    expect(mt["lvrProxy"]?.value).toBe(D(1.6).toString());
    expect(mt["lvrDecompositionResidual"]?.value).toBe("0");
  });

  it("values fees per block, counts time in range, missed fees, idle share and markouts", () => {
    const Q128 = 1n << 128n;
    const r0 = rec({ bn: 10n, amt0: D(1), amt1: D(100), p18: D(100), posLiq: 10n ** 18n });
    const r1 = rec({ bn: 11n, amt0: D(0.9), amt1: D(110), p18: D(100), unc1: D(1), posLiq: 10n ** 18n }); // trade: +10 token1 for 0.1 token0
    const r2 = rec({ bn: 12n, amt0: D(0.9), amt1: D(110), p18: D(110), inRange: false, fg1: 5n * Q128, posLiq: 10n ** 18n, idle1: D(10), unc1: D(1) });
    const mt = computeSegment([r0, r1, r2], { ...opts, from: 10n, to: 12n, budget0: D(1), budget1: D(100) });
    expect(mt["lpFeesValue"]?.value).toBe(D(1).toString());
    expect(mt["timeInRangeBps"]?.value).toBe("5000"); // 1 of the 2 attributed blocks
    expect(mt["missedFeesValue"]?.value).toBe((5n * 10n ** 18n).toString()); // L·Δfg/2^128 = 5 token1 wei·1e18
    // markout 1 block: Δx = −0.1 valued at P(12) = 110 → −11, Δy = +10 → −1 (adverse for the LP)
    expect(mt["markout_1b"]?.value).toBe((-D(1)).toString());
    // idle share: block 11: 0; block 12: 10 / (10 + 0.9·110 + 110) = 10/219 → 456 bps; average 228
    expect(mt["idleShareAvgBps"]?.value).toBe("228");
  });

  it("headline is candidate minus baseline, decomposed", () => {
    const base = computeSegment(
      [rec({ bn: 1n, amt0: D(0.1), p18: D(60_000) }), rec({ bn: 2n, amt0: D(0.09), amt1: D(608.4), idle1: D(2), fees1Cum: D(2), p18: D(61_000), hookGasSwaps: 100n })],
      { ...opts, budget0: D(0.1) },
    );
    const cand = computeSegment(
      [rec({ bn: 1n, amt0: D(0.1), p18: D(60_000) }), rec({ bn: 2n, amt0: D(0.09), amt1: D(608.4), idle1: D(3), fees1Cum: D(3), p18: D(61_000), hookGasSwaps: 130n })],
      { ...opts, budget0: D(0.1) },
    );
    const h = headline(cand, base, "c", "b", "full");
    expect(h.deltaHedgedLpPnl.value).toBe(D(1).toString());
    expect(h.decomposition["dFees"]?.value).toBe(D(1).toString());
    expect(h.decomposition["dLvrProxy"]?.value).toBe("0");
    expect(h.decomposition["dGas"]?.value).toBe("30");
  });

  it("priceE18 and val", () => {
    expect(priceE18(1n << 96n)).toBe(E18);
    expect(priceE18(2n << 96n)).toBe(4n * E18);
    expect(val(D(2), D(3), D(4))).toBe(D(11));
  });
});

describe("ADR-026 arbitrage identity with a protocol share", () => {
  it("adds the protocol share to per-token conservation and to the valued identity, reported separately", () => {
    // price 1; the arb pays 1,000 token0 (fee 4 = 3 to LPs + 1 to the protocol) and receives 990 token1
    const r = rec({ bn: 1n, p18: E18, arbA0: -1000n, arbA1: 990n, arbDH0: 996n, arbDH1: -990n, arbDF0: 3n, arbPF0: 1n, arbLpN: 1n, arbFeeAmount: 4n });
    const i = arbIdentity([r]);
    expect(i.violations).toBe(0); // dust recorded by Solidity = a + ΔH + ΔF + ΔP = 0
    expect(i.arbProtocolFeesPaid).toBe(1n);
    expect(i.arbFeesPaid).toBe(3n);
    expect(i.arbNetProfit).toBe(-10n);
    expect(i.lpExFeeLoss).toBe(-6n);
    expect(i.arbGrossProfit).toBe(-6n); // net + LP fees + protocol fees
    expect(i.valuedResidual).toBe(0n);
    expect(i.feeEstimateVsAccrual).toBe(0n); // recorded input·f/1e6 = ΔF − dust + ΔP on the input token
    // without the protocol term the valued identity would be off by exactly the protocol share
    const noPf = arbIdentity([{ ...r, arbPF0: 0n }]);
    expect(noPf.valuedResidual).toBe(1n);
  });
});

