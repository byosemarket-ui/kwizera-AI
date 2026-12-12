import { supportedPressureProducer } from "./current-authority.js";
/**
 * Phase 05 / Phase 7 Step 7.2 remediation — multi-timeframe pressure context.
 * Role sets follow production timeframe-roles: unassigned TFs stay explicit.
 * Missing freshness authority is NOT treated as confirmed fresh.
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
  const t = String(tf || "").trim().toUpperCase();
  if (HIGHER.has(t)) return "HIGHER";
  if (LOWER.has(t)) return "LOWER";
  if (MACRO.has(t)) return "MACRO_CONTEXT";
  if (UNASSIGNED.has(t)) return "UNASSIGNED";
  return "UNASSIGNED";
}

function authorityRank(a: MifBuyerSellerPressureAssessment): number {
  let rank = 0;
  if (a.confirmedEligible === true) rank += 8;
  if (a.status === "VALID") rank += 4;
  else if (a.status === "WARNING") rank += 2;
  if (a.sourceObservationRevisionKey) rank += 1;
  return rank;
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
        && f.freshnessKnown === true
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

/**
 * Production MTF assembly: bind one consumer cutoff and derive staleByTimeframe from
 * genuine producer `currentFresh` without overwriting assessment authority fields.
 */
export function assembleProductionMultiTimeframePressure(input: {
  providerSymbol: string;
  assessments: readonly MifBuyerSellerPressureAssessment[];
  assessmentTimestamp: string;
}): HfmMultiTimeframePressureContext {
  const consumerAsOfSec = Math.floor(Date.parse(input.assessmentTimestamp) / 1000);
  const staleByTimeframe = Object.fromEntries(
    input.assessments
      .filter((a) => a.currentFresh != null)
      .map((a) => [a.timeframe, !a.currentFresh]),
  );
  return buildMultiTimeframePressureContext({
    providerSymbol: input.providerSymbol,
    assessments: input.assessments,
    consumerAsOfSec: Number.isFinite(consumerAsOfSec) ? consumerAsOfSec : null,
    staleByTimeframe,
    assessedAt: input.assessmentTimestamp,
  });
}

export function buildMultiTimeframePressureContext(input: {
  providerSymbol: string;
  assessments: readonly MifBuyerSellerPressureAssessment[];
  /** Explicit stale flags by timeframe. Missing entry ⇒ freshness unknown (not fresh). */
  staleByTimeframe?: Record<string, boolean>;
  /** When set, frames must share this consumer cutoff (or assessment cutoff). */
  consumerAsOfSec?: number | null;
  assessedAt?: string;
}): HfmMultiTimeframePressureContext {
  const symbol = String(input.providerSymbol || "").trim().toUpperCase();
  const requiredCutoff =
    typeof input.consumerAsOfSec === "number" && Number.isFinite(input.consumerAsOfSec)
      ? Math.trunc(input.consumerAsOfSec)
      : null;
  const notes: string[] = [
    "do_not_average_conflicting_timeframes",
    "M3/H2/H6/H12 remain UNASSIGNED strategy roles — numerical frames may still publish",
    "W1 is MACRO_CONTEXT — excluded from higher/lower directional bias",
    "missing_freshness_authority_is_not_confirmed_fresh",
  ];

  const cutoffs = new Set(input.assessments.map(a => a.consumerAsOfSec));
  const commonCutoff = requiredCutoff ?? (cutoffs.size === 1 ? input.assessments[0]?.consumerAsOfSec : null);
  const byTf = new Map<string, MifBuyerSellerPressureAssessment[]>();
  for (const a of input.assessments) {
    const tf = String(a.timeframe || "").trim().toUpperCase();
    if (!tf) {
      notes.push("missing_timeframe_ignored");
      continue;
    }
    const list = byTf.get(tf) ?? [];
    list.push(a);
    byTf.set(tf, list);
  }

  const frames: HfmPressureTimeframeSummary[] = [];
  for (const [tf, list] of byTf) {
    let chosen: MifBuyerSellerPressureAssessment | null = null;
    if (list.length === 1) {
      chosen = list[0]!;
    } else {
      // Deterministic duplicate authority: prefer higher rank; withhold if conflicting material.
      const ranked = [...list].sort((x, y) => {
        const d = authorityRank(y) - authorityRank(x);
        if (d !== 0) return d;
        return String(x.assessmentId).localeCompare(String(y.assessmentId));
      });
      const top = ranked[0]!;
      const conflict = ranked.some(
        (o) =>
          o !== top
          && (
            o.dominantSide !== top.dominantSide
            || o.sourceObservationRevisionKey !== top.sourceObservationRevisionKey
            || o.confirmedEligible !== top.confirmedEligible
          ),
      );
      if (conflict) {
        notes.push(`duplicate_timeframe_conflict_withheld:${tf}`);
        frames.push({
          timeframe: tf,
          available: false,
          stale: true,
          freshnessKnown: true,
          dominantSide: "INSUFFICIENT_EVIDENCE",
          pressureImbalance: null,
          evidenceQuality: "INSUFFICIENT_DATA",
          dataClassification: "INSUFFICIENT_DATA",
          assessmentId: null,
          confirmedEligible: false,
          roleClass: roleClassFor(tf),
          exclusionReason: "DUPLICATE_TIMEFRAME_CONFLICT",
        });
        continue;
      }
      chosen = top;
      notes.push(`duplicate_timeframe_resolved_by_authority:${tf}:${chosen.assessmentId}`);
    }

    if (!chosen) continue;
    if (chosen.providerSymbol?.toUpperCase() !== symbol) {
      notes.push(`symbol_mismatch_ignored:${tf}:${chosen.providerSymbol}`);
      continue;
    }
    if (!chosen.providerId || chosen.providerId !== MIF_PROVIDER_ID) {
      notes.push(`provider_mismatch_or_missing:${tf}`);
      continue;
    }
    if (!supportedPressureProducer(chosen) || !chosen.sourceObservationRevisionKey) {
      notes.push(`incomplete_producer_metadata_ignored:${tf}`);
      continue;
    }
    if (requiredCutoff != null) {
      if (chosen.consumerAsOfSec == null || chosen.consumerAsOfSec !== requiredCutoff) {
        notes.push(`cutoff_mismatch_ignored:${tf}`);
        continue;
      }
    }

    const staleKeyPresent =
      input.staleByTimeframe != null
      && (Object.prototype.hasOwnProperty.call(input.staleByTimeframe, tf)
        || Object.prototype.hasOwnProperty.call(input.staleByTimeframe, chosen.timeframe));
    const freshnessKnown = staleKeyPresent && typeof input.staleByTimeframe?.[tf] === "boolean";
    const stale = staleKeyPresent
      ? Boolean(input.staleByTimeframe?.[tf] ?? input.staleByTimeframe?.[chosen.timeframe])
      : true; // unknown freshness ⇒ treat as not usable for confirmed bias

    const confirmed = chosen.confirmedEligible === true && chosen.currentFresh !== false && commonCutoff != null && chosen.consumerAsOfSec === commonCutoff;
    const scored =
      chosen.status !== "BLOCKED"
      && chosen.status !== "INSUFFICIENT_DATA"
      && chosen.buyingPressureScore != null
      && chosen.measurablePressure === true;
    const available =
      scored
      && chosen.status !== "PROVISIONAL"
      && chosen.status !== "DEGRADED"
      && freshnessKnown
      && !stale;

    frames.push({
      timeframe: tf,
      available,
      stale,
      freshnessKnown,
      dominantSide: chosen.dominantSide,
      pressureImbalance: chosen.pressureImbalance,
      evidenceQuality: chosen.evidenceQuality,
      dataClassification: chosen.dataClassification,
      assessmentId: chosen.assessmentId,
      confirmedEligible: confirmed,
      roleClass: roleClassFor(tf),
      exclusionReason: available
        ? null
        : !freshnessKnown
          ? "FRESHNESS_UNKNOWN"
          : stale
            ? "STALE"
            : !confirmed
              ? "NOT_CONFIRMED"
              : "NOT_AVAILABLE",
    });
  }

  const usable = frames.filter(
    (f) =>
      f.available
      && !f.stale
      && f.freshnessKnown === true
      && f.confirmedEligible === true,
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
