/**
 * Phase 11 — select ordered adjacent XABCD pivot windows.
 * Reuses StructureSwing; does not invent a competing swing detector.
 * Adjacent-only. Invalid inputs refuse rather than emit a window.
 */
import type { StructureSwing } from "../../../../../forex-structure/types.js";
import { confirmedOnly } from "../patterns/geometry.js";
import type { MifHarmonicOrientation, MifHarmonicPivotRef, MifHarmonicPolicy } from "./types.js";

export interface XabcdWindow {
  orientation: MifHarmonicOrientation;
  pivots: [StructureSwing, StructureSwing, StructureSwing, StructureSwing, StructureSwing];
  allConfirmed: boolean;
}

export interface XabcdSelectResult {
  windows: XabcdWindow[];
  refusal: string | null;
}

function alternateOk(
  a: StructureSwing,
  b: StructureSwing,
  expectedA: "HIGH" | "LOW",
): boolean {
  return a.kind === expectedA && b.kind !== a.kind;
}

function barsOk(a: StructureSwing, b: StructureSwing, minBars: number): boolean {
  return Math.abs(b.index - a.index) >= minBars;
}

function chronological(a: StructureSwing, b: StructureSwing): boolean {
  return a.time < b.time && a.index < b.index;
}

function swingAdmissible(s: StructureSwing): boolean {
  return typeof s.id === "string" && s.id.length > 0
    && (s.kind === "HIGH" || s.kind === "LOW")
    && (s.status === "CONFIRMED" || s.status === "PROVISIONAL")
    && Number.isFinite(s.price)
    && Number.isFinite(s.time)
    && Number.isSafeInteger(s.index)
    && s.index >= 0;
}

function distinctPrices(pivots: StructureSwing[], tickSize: number | null): boolean {
  const eps = tickSize != null && tickSize > 0 ? tickSize / 2 : 1e-12;
  for (let i = 0; i < pivots.length; i++) {
    for (let j = i + 1; j < pivots.length; j++) {
      if (Math.abs(pivots[i]!.price - pivots[j]!.price) <= eps && pivots[i]!.kind === pivots[j]!.kind) {
        if (pivots[i]!.time === pivots[j]!.time || pivots[i]!.index === pivots[j]!.index) {
          return false;
        }
      }
      if (pivots[i]!.id === pivots[j]!.id) return false;
    }
  }
  return true;
}

function chronologyConflicts(pool: readonly StructureSwing[]): string | null {
  const ids = new Set<string>();
  const keys = new Map<string, StructureSwing>();
  for (const s of pool) {
    if (!swingAdmissible(s)) return "NONFINITE_OR_UNSAFE_SWING";
    if (ids.has(s.id)) return "DUPLICATE_SWING_ID";
    ids.add(s.id);
    const key = `${s.index}:${s.time}`;
    const prior = keys.get(key);
    // Same-kind duplicates at one bar are conflicting input. Opposite-kind A1
    // fractals on one bar are ambiguous order, not a malformed series: refuse
    // only windows that would have to order those two pivots.
    if (prior && prior.id !== s.id && prior.kind === s.kind) return "CONFLICTING_SAME_KEY";
    if (!prior) keys.set(key, s);
  }
  for (let i = 1; i < pool.length; i++) {
    const a = pool[i - 1]!;
    const b = pool[i]!;
    if (a.index === b.index && a.kind !== b.kind) continue;
    if (!(a.index < b.index && a.time < b.time) && !(a.time === b.time && a.index === b.index && a.id === b.id)) {
      if (a.index >= b.index || a.time >= b.time) return "NON_INCREASING_CHRONOLOGY";
    }
  }
  return null;
}

/**
 * Enumerate alternating 5-pivot windows.
 * Bullish: X=LOW A=HIGH B=LOW C=HIGH D=LOW
 * Bearish: X=HIGH A=LOW B=HIGH C=LOW D=HIGH
 */
export function selectXabcdWindows(
  swings: readonly StructureSwing[],
  policy: MifHarmonicPolicy,
  opts?: { tickSize?: number | null; includeProvisionalTip?: boolean },
): XabcdWindow[] {
  return selectXabcdWindowsDetailed(swings, policy, opts).windows;
}

export function selectXabcdWindowsDetailed(
  swings: readonly StructureSwing[],
  policy: MifHarmonicPolicy,
  opts?: { tickSize?: number | null; includeProvisionalTip?: boolean },
): XabcdSelectResult {
  if (!Array.isArray(swings) || swings.length > (policy.maxSwings ?? 1200)) {
    return { windows: [], refusal: "SWING_INPUT_CAP" };
  }
  if (swings.some((s) => !swingAdmissible(s))) {
    return { windows: [], refusal: "NONFINITE_OR_UNSAFE_SWING" };
  }
  const confirmed = confirmedOnly(swings);
  let pool = confirmed;
  if (opts?.includeProvisionalTip) {
    const tip = swings
      .filter((s) => s.status === "PROVISIONAL")
      .slice()
      .sort((a, b) => (a.time !== b.time ? a.time - b.time : a.index - b.index));
    const lastProv = tip[tip.length - 1];
    if (lastProv && !confirmed.some((c) => c.id === lastProv.id)) {
      pool = [...confirmed, lastProv].sort((a, b) =>
        a.time !== b.time ? a.time - b.time : a.index - b.index,
      );
    }
  }
  const conflict = chronologyConflicts(pool);
  if (conflict) return { windows: [], refusal: conflict };

  const out: XabcdWindow[] = [];
  const minBars = policy.minBarsBetweenPivots;
  const tickSize = opts?.tickSize ?? null;

  for (let i = 0; i + 4 < pool.length; i++) {
    for (const orientation of ["BULLISH", "BEARISH"] as const) {
      const xKind: "HIGH" | "LOW" = orientation === "BULLISH" ? "LOW" : "HIGH";
      const seq = [pool[i]!, pool[i + 1]!, pool[i + 2]!, pool[i + 3]!, pool[i + 4]!] as const;
      let ok = seq[0].kind === xKind;
      for (let k = 0; k < 4; k++) {
        if (!alternateOk(seq[k]!, seq[k + 1]!, seq[k]!.kind)) {
          ok = false;
          break;
        }
        if (!chronological(seq[k]!, seq[k + 1]!)) {
          ok = false;
          break;
        }
        if (!barsOk(seq[k]!, seq[k + 1]!, minBars)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (!distinctPrices([...seq], tickSize)) continue;
      const xabcConfirmed = seq.slice(0, 4).every((s) => s.status === "CONFIRMED");
      if (!xabcConfirmed) continue;
      const allConfirmed = seq.every((s) => s.status === "CONFIRMED");
      out.push({ orientation, pivots: [...seq] as XabcdWindow["pivots"], allConfirmed });
    }
  }
  return { windows: out, refusal: null };
}

export function swingToHarmonicPivot(
  role: MifHarmonicPivotRef["role"],
  s: StructureSwing,
): MifHarmonicPivotRef {
  return {
    role,
    swingId: s.id,
    kind: s.kind,
    price: s.price,
    timeSec: s.time,
    index: s.index,
    status: s.status === "CONFIRMED" ? "CONFIRMED" : "PROVISIONAL",
  };
}
