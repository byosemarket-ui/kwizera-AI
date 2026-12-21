/**
 * Phase 12 Step 12.2 — Unified Chart Analysis numerical safety (P12-F007).
 *
 * The oracle is independent of the engine: it converts every IEEE-754 double to its exact
 * rational value (BigInt numerator / power-of-two denominator) and decides alignment with exact
 * arithmetic — no floating-point midpoint, product or division is shared with the engine.
 */
import { describe, it, expect } from "vitest";
import {
  assessMifUnifiedChartAnalysis,
  canonicalSerialize,
  compareBoundaryToLevel,
  contentDigest,
  correlatePatternFibonacci,
  MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS,
  safeMidpoint,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { buildFixturePair } from "./fixtures/unified-authority-fixture";

type Rat = { n: bigint; d: bigint }; // d > 0

function exact(x: number): Rat {
  if (!Number.isFinite(x)) throw new Error("oracle domain");
  if (x === 0) return { n: 0n, d: 1n };
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, x);
  const hi = buf.getUint32(0);
  const lo = buf.getUint32(4);
  const sign = hi >>> 31 ? -1n : 1n;
  const expBits = (hi >>> 20) & 0x7ff;
  const mantissa = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let m: bigint;
  let e: number;
  if (expBits === 0) {
    m = mantissa;
    e = -1074;
  } else {
    m = mantissa | (1n << 52n);
    e = expBits - 1075;
  }
  return e >= 0 ? { n: sign * m * (1n << BigInt(e)), d: 1n } : { n: sign * m, d: 1n << BigInt(-e) };
}
const mul = (a: Rat, b: Rat): Rat => ({ n: a.n * b.n, d: a.d * b.d });
const add = (a: Rat, b: Rat): Rat => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
const sub = (a: Rat, b: Rat): Rat => add(a, { n: -b.n, d: b.d });
const abs = (a: Rat): Rat => ({ n: a.n < 0n ? -a.n : a.n, d: a.d });
const lte = (a: Rat, b: Rat): boolean => a.n * b.d <= b.n * a.d;
const half: Rat = { n: 1n, d: 2n };

function oracleWithin(a: number, b: number, atr: number | null, tolRel: number, tolAtr: number): boolean {
  const A = exact(a);
  const B = exact(b);
  const mid = mul(add(A, B), half);
  const rel = mul(exact(tolRel), mid);
  const atrPart = atr != null && atr > 0 ? mul(exact(tolAtr), exact(atr)) : { n: 0n, d: 1n };
  const tol = lte(rel, atrPart) ? atrPart : rel;
  return lte(abs(sub(A, B)), tol);
}

const P = MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS;
const cmp = (a: number, b: number, atr: number | null = null) =>
  compareBoundaryToLevel({ boundaryPrice: a, levelPrice: b, atr, tolRel: P.confluenceTolRel, tolAtrMult: P.confluenceTolAtrMult });

describe("P12-F007 safe arithmetic", () => {
  it("prior extreme-magnitude mismatches now agree with the exact oracle (9 documented cases)", () => {
    const cases: Array<[number, number]> = [
      [1e308, 1.1e308],
      [1.7e308, 1.69e308],
      [1.7e308, 1.7e308],
      [1.79e308, 1.7e308],
      [1e308, 1e308],
      [1e308, 5e307],
      [1.5e308, 1.5e308 * 0.9985],
      [1.5e308, 1.5e308 * 0.99],
      [8e307, 1.6e308],
    ];
    expect(cases).toHaveLength(9);
    for (const [a, b] of cases) {
      const r = cmp(a, b);
      expect(r.ok, `${a} vs ${b}`).toBe(true);
      if (r.ok) {
        expect(Number.isFinite(r.mid) && Number.isFinite(r.tolerance) && Number.isFinite(r.distance)).toBe(true);
        expect(r.withinTolerance, `${a} vs ${b}`).toBe(oracleWithin(a, b, null, P.confluenceTolRel, P.confluenceTolAtrMult));
      }
    }
    expect(safeMidpoint(1.7e308, 1.7e308)).toBe(1.7e308);
  });

  it("unsupported inputs fail closed with explicit reasons", () => {
    expect(cmp(Number.NaN, 1)).toEqual({ ok: false, reason: "PRICE_NOT_FINITE" });
    expect(cmp(1, Number.POSITIVE_INFINITY)).toEqual({ ok: false, reason: "PRICE_NOT_FINITE" });
    expect(cmp(0, 1)).toEqual({ ok: false, reason: "PRICE_NOT_POSITIVE" });
    expect(cmp(-5, 1)).toEqual({ ok: false, reason: "PRICE_NOT_POSITIVE" });
    expect(cmp(100, 100, Number.NaN)).toEqual({ ok: false, reason: "ATR_NOT_FINITE" });
    expect(cmp(100, 100, Number.POSITIVE_INFINITY)).toEqual({ ok: false, reason: "ATR_NOT_FINITE" });
  });

  it("subnormal prices stay exact and finite", () => {
    for (const [a, b] of [[5e-324, 1e-323], [1e-320, 1.0001e-320], [2.2250738585072014e-308, 2.2250738585072014e-308]] as const) {
      const r = cmp(a, b);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.withinTolerance).toBe(oracleWithin(a, b, null, P.confluenceTolRel, P.confluenceTolAtrMult));
    }
  });

  it("legacy max(|mid|,1) floor is gone: sub-1 prices honour the documented 0.15% basis", () => {
    const r = cmp(0.5, 0.5008);
    expect(r.ok && r.withinTolerance).toBe(false);
    expect(oracleWithin(0.5, 0.5008, null, P.confluenceTolRel, P.confluenceTolAtrMult)).toBe(false);
    const near = cmp(0.5, 0.50049);
    expect(near.ok && near.withinTolerance).toBe(true);
  });

  it("576 comparisons over 12 timeframes × 4 instruments × 2 orientations match the exact oracle", () => {
    const timeframes = ["M1", "M2", "M3", "M5", "M10", "M15", "M30", "H1", "H4", "D1", "W1", "MN1"];
    const instruments: Array<[string, number, number]> = [
      ["XAUUSD", 2350.55, 3.2],
      ["EURUSD", 1.08765, 0.0009],
      ["USDJPY", 151.234, 0.18],
      ["BTCUSD", 61250.5, 420],
    ];
    const fractions = [0, 0.5, 0.99, 1.01, 2, 10];
    let compared = 0;
    for (const tf of timeframes) {
      for (const [symbol, price, atr] of instruments) {
        for (const orientation of [1, -1] as const) {
          const tol = Math.max(P.confluenceTolRel * price, P.confluenceTolAtrMult * atr);
          const levels = fractions.map((f, i) => ({
            ratio: 0.1 + i / 10,
            price: price + orientation * f * tol,
            kind: "retracement" as const,
          }));
          const pair = buildFixturePair({ symbol, timeframe: tf, detections: [{ id: `d-${tf}-${symbol}`, necklinePrice: price }], levels, atr });
          const u = assessMifUnifiedChartAnalysis({
            pattern: pair.pattern,
            fibonacci: pair.fibonacci,
            assessmentTimestamp: pair.timestamp,
          });
          expect(u.authority.eligible, `${tf}/${symbol}`).toBe(true);
          expect(u.relationships.length).toBe(levels.length);
          for (const r of u.relationships) {
            const expected = oracleWithin(r.patternReference.price!, r.fibonacciPrice!, atr, P.confluenceTolRel, P.confluenceTolAtrMult);
            expect(r.withinTolerance, `${tf}/${symbol}/${orientation}/${r.fibonacciRatio}`).toBe(expected);
            compared += 1;
          }
        }
      }
    }
    expect(compared).toBe(12 * 4 * 2 * fractions.length);
    expect(compared).toBe(576);
  });

  it("randomized (seeded) magnitude sweep agrees with the exact oracle outside the rounding-guard band", () => {
    let seed = 0x9e3779b9;
    const rnd = () => {
      seed = (Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x6d2b79f5) >>> 0;
      return seed / 2 ** 32;
    };
    let compared = 0;
    for (let i = 0; i < 2000; i += 1) {
      const exp = Math.floor(rnd() * 600) - 300;
      const a = (0.5 + rnd()) * 10 ** exp;
      const rel = (rnd() - 0.5) * 0.01;
      const b = a * (1 + rel);
      const atr = rnd() < 0.5 ? null : a * rnd() * 0.01;
      if (!Number.isFinite(a) || !Number.isFinite(b) || b <= 0) continue;
      const r = cmp(a, b, atr);
      if (!r.ok) continue;
      // Skip the sub-ulp band around the exact boundary where double product rounding is
      // legitimately indistinguishable from the exact rational decision.
      if (Math.abs(r.distance - r.tolerance) <= r.tolerance * 1e-12) continue;
      expect(r.withinTolerance).toBe(oracleWithin(a, b, atr, P.confluenceTolRel, P.confluenceTolAtrMult));
      compared += 1;
    }
    expect(compared).toBeGreaterThan(1900);
  });
});

describe("P12-F007 canonical serialization", () => {
  it("NaN, Infinity, -Infinity and null never collide", () => {
    const digests = new Set([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, null].map((v) => contentDigest({ v })));
    expect(digests.size).toBe(4);
    expect(canonicalSerialize({ v: Number.NaN })).not.toBe(canonicalSerialize({ v: null }));
  });

  it("key order does not change the digest; array order does", () => {
    expect(contentDigest({ a: 1, b: [1, 2] })).toBe(contentDigest({ b: [1, 2], a: 1 }));
    expect(contentDigest({ a: [1, 2] })).not.toBe(contentDigest({ a: [2, 1] }));
  });
});

describe("P12-F007 end-to-end numeric refusal", () => {
  it("a non-finite Fibonacci level is never published as NaN/null-collapsed evidence", () => {
    const pair = buildFixturePair();
    const fib = structuredClone(pair.fibonacci);
    fib.retracements[0]!.price = Number.NaN;
    const { relationships } = correlatePatternFibonacci({
      pattern: pair.pattern,
      fibonacci: fib,
      policy: P,
      cutoff: pair.cutoff,
      fibonacciUsableUtc: pair.cutoff - 1200,
      impulseId: pair.fibonacci.evidence!.impulseId,
    });
    const bad = relationships.filter((r) => r.numericReason != null);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.numericReason).toBe("PRICE_NOT_FINITE");
    expect(bad[0]!.eligible).toBe(false);
    expect(bad[0]!.fibonacciPrice).toBeNull();
    for (const r of relationships) {
      expect(Object.values(r).some((v) => typeof v === "number" && Number.isNaN(v))).toBe(false);
    }
    // Tampered evidence cannot join the authoritative path at all.
    const u = assessMifUnifiedChartAnalysis({ pattern: pair.pattern, fibonacci: fib, assessmentTimestamp: pair.timestamp });
    expect(u.relationships).toHaveLength(0);
    expect(u.authority.eligible).toBe(false);
  });

  it("a non-positive pattern boundary is excluded with an explicit numeric reason", () => {
    const pair = buildFixturePair({ detections: [{ id: "neg", necklinePrice: -10 }] });
    const u = assessMifUnifiedChartAnalysis({ pattern: pair.pattern, fibonacci: pair.fibonacci, assessmentTimestamp: pair.timestamp });
    expect(u.relationships.every((r) => r.numericReason === "PRICE_NOT_POSITIVE")).toBe(true);
    expect(u.confluence.grade).toBe("WITHHELD");
    expect(u.status).toBe("DEGRADED");
    expect(u.findings.some((f) => f.code === "NUMERIC_UNSUPPORTED")).toBe(true);
    expect(JSON.stringify(u)).not.toContain("NaN");
  });

  it("overflow-prone midpoint does not manufacture a hit", () => {
    const pair = buildFixturePair({
      detections: [{ id: "big", necklinePrice: 1e308 }],
      levels: [{ ratio: 0.5, price: 1.1e308, kind: "retracement" }],
      atr: null,
    });
    const u = assessMifUnifiedChartAnalysis({ pattern: pair.pattern, fibonacci: pair.fibonacci, assessmentTimestamp: pair.timestamp });
    const r = u.relationships[0]!;
    expect(r.numericReason).toBeNull();
    expect(r.withinTolerance).toBe(false);
    expect(Number.isFinite(r.effectiveTolerance!)).toBe(true);
  });
});
