/**
 * Phase 05 / Phase 7 Step 7.2 — multi-timeframe pressure context (no averaging of conflicts).
 * Role sets follow production timeframe-roles: unassigned TFs stay explicit.
 */
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import type { MifBuyerSellerPressureAssessment } from "./types.js";
import type {
  HfmMultiTimeframePressureContext,
  HfmMtfPressureAlignment,
  HfmPressureDominantSide,
  HfmPressureTimeframeSummary,
} from "./types.js";

/** Matches production PRIMARY_DIRECTION / MAJOR_CONTEXT frames used as higher bias. */
const HIGHER = new Set(["H4", "D1", "H1"]);
/** Matches production lower confirmation / opportunity frames. */
const LOWER = new Set(["M30", "M15", "M5", "M1"]);
/** W1 is MACRO_CONTEXT — not higher/lower directional bias. */
const MACRO = new Set(["W1"]);
/** Supported numerically but without dedicated strategy role assignment. */
const UNASSIGNED = new Set(["M3", "H2", "H6", "H12"]);

function roleClassFor(tf: string): HfmPressureTimeframeSummary["roleClass"] {
  const t = String(tf || "").toUpperCase();
  if (HIGHER.has(t)) return "HIGHER";
  if (LOWER.has(t)) return "LOWER";
  if (MACRO.has(t)) return "MACRO_CONTEXT";
  if (UNASSIGNED.has(t)) return "UNASSIGNED";
  return "UNASSIGNED";
}

function biasFromFrames(
  frames: readonly HfmPressureTimeframeSummary[],
  set: Set<string>,
): HfmPressureDominantSide {
  const sides = frames
    .filter(
      (f) =>
        f.available
        && !f.stale
        && set.has(f.timeframe)
        && f.confirmedEligible === true
        && (f.dominantSide === "BUYERS_DOMINANT" || f.dominantSide === "SELLERS_DOMINANT"),
    )
    .map((f) => f.dominantSide);
  if (!sides.length) return "INSUFFICIENT_EVIDENCE";
  const buy = sides.filter((s) => s === "BUYERS_DOMINANT").length;
  const sell = sides.filter((s) => s === "SELLERS_DOMINANT").length;
  if (buy > 0 && sell > 0) return "MIXED";
  if (buy > sell) return "BUYERS_DOMINANT";
  if (sell > buy) return "SELLERS_DOMINANT";
  return "INSUFFICIENT_EVIDENCE";
}

export function buildMultiTimeframePressureContext(input: {
  providerSymbol: string;
  assessments: readonly MifBuyerSellerPressureAssessment[];
  /** Optional stale flags by timeframe. */
  staleByTimeframe?: Record<string, boolean>;
  assessedAt?: string;
}): HfmMultiTimeframePressureContext {
  const symbol = String(input.providerSymbol || "").trim().toUpperCase();
  const seenTf = new Set<string>();
  const notes: string[] = [
    "do_not_average_conflicting_timeframes",
    "M3/H2/H6/H12 remain UNASSIGNED strategy roles — numerical frames may still publish",
    "W1 is MACRO_CONTEXT — excluded from higher/lower directional bias",
  ];

  const frames: HfmPressureTimeframeSummary[] = [];
  for (const a of input.assessments) {
    const tf = String(a.timeframe || "").toUpperCase();
    if (seenTf.has(tf)) {
      notes.push(`duplicate_timeframe_ignored:${tf}`);
      continue;
    }
    if (a.providerSymbol && a.providerSymbol.toUpperCase() !== symbol) {
      notes.push(`symbol_mismatch_ignored:${tf}:${a.providerSymbol}`);
      continue;
    }
    if (a.providerId && a.providerId !== MIF_PROVIDER_ID) {
      notes.push(`provider_mismatch_ignored:${tf}`);
      continue;
    }
    seenTf.add(tf);
    const confirmed = a.confirmedEligible === true;
    const scored =
      a.status !== "BLOCKED"
      && a.status !== "INSUFFICIENT_DATA"
      && a.buyingPressureScore != null;
    // Descriptive availability ≠ confirmed bias eligibility.
    const available = scored && a.status !== "PROVISIONAL" && a.status !== "DEGRADED";
    frames.push({
      timeframe: tf,
      available,
      stale: Boolean(input.staleByTimeframe?.[tf] ?? input.staleByTimeframe?.[a.timeframe]),
      dominantSide: a.dominantSide,
      pressureImbalance: a.pressureImbalance,
      evidenceQuality: a.evidenceQuality,
      dataClassification: a.dataClassification,
      assessmentId: a.assessmentId,
      confirmedEligible: confirmed,
      roleClass: roleClassFor(tf),
    });
  }

  const usable = frames.filter(
    (f) => f.available && !f.stale && f.confirmedEligible === true,
  );
  let alignment: HfmMtfPressureAlignment = "INSUFFICIENT_DATA";
  if (usable.length >= 2) {
    const dirs = usable
      .map((f) => f.dominantSide)
      .filter((s) => s === "BUYERS_DOMINANT" || s === "SELLERS_DOMINANT");
    const buy = dirs.filter((s) => s === "BUYERS_DOMINANT").length;
    const sell = dirs.filter((s) => s === "SELLERS_DOMINANT").length;
    if (buy > 0 && sell > 0) alignment = "CONFLICTING";
    else if (dirs.length >= 2 && (buy === dirs.length || sell === dirs.length)) {
      alignment = "ALIGNED";
    } else if (dirs.length >= 1) alignment = "PARTIAL";
    else alignment = "PARTIAL";
  } else if (usable.length === 1) {
    alignment = "PARTIAL";
  }

  return {
    providerId: MIF_PROVIDER_ID,
    providerSymbol: symbol,
    assessedAt: input.assessedAt ?? new Date().toISOString(),
    frames,
    alignment,
    higherTimeframeBias: biasFromFrames(frames, HIGHER),
    lowerTimeframeBias: biasFromFrames(frames, LOWER),
    notes,
    doesNotAverageConflictingFrames: true,
  };
}
