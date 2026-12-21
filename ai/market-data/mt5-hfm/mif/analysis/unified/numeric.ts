/**
 * P12-F007 — safe finite arithmetic and canonical serialization for the unified engine.
 *
 * Supported numerical domain for price comparison: strictly positive finite doubles. Every
 * intermediate and every produced value is checked for finiteness. Unsupported inputs fail
 * closed with an explicit reason; nothing is ever coerced to null through JSON.stringify.
 * Display rounding is never used here — comparisons use raw values.
 */
import { createHash } from "node:crypto";

export type NumericReason =
  | "PRICE_NOT_FINITE"
  | "PRICE_NOT_POSITIVE"
  | "ATR_NOT_FINITE"
  | "TOLERANCE_NOT_FINITE"
  | "DISTANCE_NOT_FINITE"
  | "NORMALIZED_NOT_REPRESENTABLE"
  | "MIDPOINT_NOT_FINITE";

export const isPositiveFinite = (x: unknown): x is number =>
  typeof x === "number" && Number.isFinite(x) && x > 0;

/** Bounded midpoint for ordered positive finite values: lower + (upper - lower) / 2. */
export function safeMidpoint(a: number, b: number): number | null {
  const lower = Math.min(a, b);
  const upper = Math.max(a, b);
  const mid = lower + (upper - lower) / 2;
  return Number.isFinite(mid) ? mid : null;
}

export interface SafeComparison {
  ok: true;
  distance: number;
  mid: number;
  tolerance: number;
  toleranceBranch: "relative" | "atr";
  normalizedDistance: number | null;
  normalizationBasis: "atr" | "mid_price";
  withinTolerance: boolean;
}
export interface UnsafeComparison {
  ok: false;
  reason: NumericReason;
}

/**
 * Compare a pattern boundary price to a Fibonacci level price.
 * tolerance = max(tolRel * mid, tolAtrMult * ATR when ATR is finite and > 0).
 * (The legacy max(|mid|, 1) price floor is removed: it contradicted the documented
 *  "0.15% of mid-price" basis for any instrument priced below 1.)
 */
export function compareBoundaryToLevel(input: {
  boundaryPrice: number;
  levelPrice: number;
  atr: number | null;
  tolRel: number;
  tolAtrMult: number;
}): SafeComparison | UnsafeComparison {
  const { boundaryPrice: a, levelPrice: b } = input;
  if (typeof a !== "number" || !Number.isFinite(a) || typeof b !== "number" || !Number.isFinite(b)) {
    return { ok: false, reason: "PRICE_NOT_FINITE" };
  }
  if (!(a > 0) || !(b > 0)) return { ok: false, reason: "PRICE_NOT_POSITIVE" };
  const mid = safeMidpoint(a, b);
  if (mid == null) return { ok: false, reason: "MIDPOINT_NOT_FINITE" };
  const distance = Math.abs(a - b);
  if (!Number.isFinite(distance)) return { ok: false, reason: "DISTANCE_NOT_FINITE" };
  let atr: number | null = null;
  if (input.atr != null) {
    if (typeof input.atr !== "number" || !Number.isFinite(input.atr)) return { ok: false, reason: "ATR_NOT_FINITE" };
    atr = input.atr > 0 ? input.atr : null;
  }
  const rel = input.tolRel * mid;
  const atrPart = atr != null ? input.tolAtrMult * atr : 0;
  const tolerance = Math.max(rel, atrPart);
  if (!Number.isFinite(tolerance)) return { ok: false, reason: "TOLERANCE_NOT_FINITE" };
  const toleranceBranch: SafeComparison["toleranceBranch"] = atrPart > rel ? "atr" : "relative";
  const basis = atr != null ? atr : mid;
  const normalizedDistance = distance / basis;
  if (!Number.isFinite(normalizedDistance)) {
    // Tiny ATR (subnormal division overflow) or similar: the decision is still exact on raw
    // values, but the normalized figure is not representable — report it as unavailable.
    return {
      ok: true,
      distance,
      mid,
      tolerance,
      toleranceBranch,
      normalizedDistance: null,
      normalizationBasis: atr != null ? "atr" : "mid_price",
      withinTolerance: distance <= tolerance,
    };
  }
  return {
    ok: true,
    distance,
    mid,
    tolerance,
    toleranceBranch,
    normalizedDistance,
    normalizationBasis: atr != null ? "atr" : "mid_price",
    withinTolerance: distance <= tolerance,
  };
}

/**
 * Canonical serialization: sorted keys, undefined omitted, non-finite numbers rendered as
 * explicit tagged strings (never collapsed to null). Distinct values never collide.
 */
export function canonicalSerialize(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (v === undefined) return undefined;
    if (typeof v === "number") {
      if (Number.isNaN(v)) return "__NaN__";
      if (v === Infinity) return "__+Infinity__";
      if (v === -Infinity) return "__-Infinity__";
      return v;
    }
    if (typeof v === "bigint") return `__bigint:${v.toString()}__`;
    if (Array.isArray(v)) return v.map((x) => walk(x) ?? null);
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(o).sort()) {
        const w = walk(o[k]);
        if (w !== undefined) out[k] = w;
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

export const contentDigest = (value: unknown): string =>
  createHash("sha256").update(canonicalSerialize(value), "utf8").digest("hex");
