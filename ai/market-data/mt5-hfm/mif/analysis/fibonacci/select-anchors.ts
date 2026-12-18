/**
 * Phase 5C Step 1A — confirmed-swing Fibonacci anchor selection.
 * Reuses forex-structure StructureSwing; never invents a second swing engine.
 *
 * Selection policy `latest_adjacent_confirmed_impulse`:
 * 1. Keep only CONFIRMED swings, sorted by (time, index, kind).
 * 2. Enumerate adjacent pairs (i, i+1) that form a valid impulse:
 *    - BULLISH: LOW → HIGH with high.price > low.price
 *    - BEARISH: HIGH → LOW with high.price > low.price
 * 3. Reject ambiguous chronology or repeated source keys. Time and index must agree.
 *    Choose the latest remaining adjacent impulse.
 *
 * PROVISIONAL / FORMING swings are never selected as confirmed anchors.
 */
import type { StructureSwing } from "../../../../../forex-structure/types.js";
import type { MifFibonacciAnchorRef, MifFibonacciOrientation } from "./types.js";

export interface MifFibImpulseCandidate {
  orientation: MifFibonacciOrientation;
  anchorA: MifFibonacciAnchorRef;
  anchorB: MifFibonacciAnchorRef;
  low: number;
  high: number;
  endIndex: number;
  endTimeSec: number;
}

function toConfirmedAnchor(s: StructureSwing): MifFibonacciAnchorRef | null {
  if (s.status !== "CONFIRMED") return null;
  if (s.kind !== "HIGH" && s.kind !== "LOW") return null;
  if (!Number.isFinite(s.price) || !Number.isFinite(s.time)) return null;
  return {
    swingId: s.id,
    kind: s.kind,
    price: s.price,
    timeSec: s.time,
    index: s.index,
    status: "CONFIRMED",
  };
}

function compareConfirmed(a: StructureSwing, b: StructureSwing): number {
  if (a.time !== b.time) return a.time - b.time;
  if (a.index !== b.index) return a.index - b.index;
  return a.kind.localeCompare(b.kind);
}

export function listConfirmedImpulseCandidates(
  swings: readonly StructureSwing[],
): MifFibImpulseCandidate[] {
  if (!Array.isArray(swings) || swings.length > 2400 || swings.some(s => !s ||
    !["CONFIRMED", "PROVISIONAL"].includes(s.status))) return [];
  const confirmed = swings
    .filter((s) => s.status === "CONFIRMED")
    .slice()
    .sort(compareConfirmed);

  const seen = new Set<string>();
  for (const [i, s] of confirmed.entries()) {
    const prev = confirmed[i-1];
    if (!toConfirmedAnchor(s) || typeof s.id !== "string" || !s.id.trim() || seen.has(s.id)
      || !Number.isSafeInteger(s.index) || s.index < 0 || !Number.isSafeInteger(s.time)
      || (prev && (prev.time >= s.time || prev.index >= s.index || !Number.isFinite(prev.price-s.price)))) return [];
    seen.add(s.id);
  }
  const out: MifFibImpulseCandidate[] = [];
  for (let i = 0; i + 1 < confirmed.length; i += 1) {
    const a = toConfirmedAnchor(confirmed[i]!);
    const b = toConfirmedAnchor(confirmed[i + 1]!);
    if (!a || !b) continue;
    if (!(a.timeSec < b.timeSec)) continue;

    if (a.kind === "LOW" && b.kind === "HIGH" && b.price > a.price) {
      out.push({
        orientation: "BULLISH",
        anchorA: a,
        anchorB: b,
        low: a.price,
        high: b.price,
        endIndex: b.index,
        endTimeSec: b.timeSec,
      });
    } else if (a.kind === "HIGH" && b.kind === "LOW" && a.price > b.price) {
      out.push({
        orientation: "BEARISH",
        anchorA: a,
        anchorB: b,
        low: b.price,
        high: a.price,
        endIndex: b.index,
        endTimeSec: b.timeSec,
      });
    }
  }
  return out;
}

/**
 * Deterministic selection: latest adjacent confirmed impulse under documented policy.
 */
export function selectLatestAdjacentConfirmedImpulse(
  swings: readonly StructureSwing[],
): {
  selected: MifFibImpulseCandidate | null;
  candidates: MifFibImpulseCandidate[];
  confirmedCount: number;
  provisionalCount: number;
} {
  if (!Array.isArray(swings) || swings.length > 2400 || swings.some(s => !s))
    return { selected: null, candidates: [], confirmedCount: 0, provisionalCount: 0 };
  const confirmedCount = swings.filter((s) => s.status === "CONFIRMED").length;
  const provisionalCount = swings.filter((s) => s.status === "PROVISIONAL").length;
  const candidates = listConfirmedImpulseCandidates(swings);
  if (candidates.length === 0) {
    return { selected: null, candidates, confirmedCount, provisionalCount };
  }
  return { selected:candidates.at(-1)!, candidates, confirmedCount, provisionalCount };
}
