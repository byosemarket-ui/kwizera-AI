import { resolveTimeframeDurationSec } from "../../canonical/candle.js";
import type { MifMtfRelationshipsAssessment } from "../mtf-relationships/types.js";
import type { HfmDeepTechnicalTrendDirection } from "./types.js";

const norm = (tf: string) => String(tf || "").trim().toUpperCase();
const directional = (d: string) => d === "BULLISH" || d === "BEARISH";

/** Verify that directional MTF bands contribute distinct timeframe evidence. */
export function evaluateDeepTechnicalMtfIndependence(input: {
  mtf: MifMtfRelationshipsAssessment | null | undefined;
  higher: HfmDeepTechnicalTrendDirection;
  intermediate: HfmDeepTechnicalTrendDirection;
  lower: HfmDeepTechnicalTrendDirection;
  primaryTimeframe: string;
  historicalCutoff?: string | null;
  /** P13-F033: UTC usability of a tip candle whose series-domain open may carry a broker offset. */
  tipUsableUtcSec?: (timeframe: string, seriesOpenTimeSec: number) => number | null;
}): { independentBandCount: number; reasons: string[] } {
  const mtf = input.mtf;
  const bands = [
    { name: "HIGHER", bias: input.higher, summary: mtf?.higherSummary },
    { name: "INTERMEDIATE", bias: input.intermediate, summary: mtf?.intermediateSummary },
    { name: "LOWER", bias: input.lower, summary: mtf?.lowerSummary },
  ].filter((b) => directional(b.bias));
  if (!mtf) return { independentBandCount: bands.length, reasons: [] };

  const reasons: string[] = [];
  const owners = new Map<string, Set<string>>();
  for (const b of bands) {
    for (const raw of b.summary?.timeframesPresent ?? []) {
      const tf = norm(raw);
      if (!owners.has(tf)) owners.set(tf, new Set());
      owners.get(tf)!.add(b.name);
    }
  }
  for (const [tf, set] of owners) {
    if (set.size > 1) reasons.push(`MTF_DUPLICATE_TIMEFRAME_ACROSS_BANDS:${tf}`);
  }

  const cutoff = input.historicalCutoff != null ? Date.parse(input.historicalCutoff) / 1000 : null;
  const contexts = mtf.contexts ?? [];
  const sourceOwners = new Map<string, Set<string>>();
  for (const b of bands) {
    for (const raw of b.summary?.timeframesPresent ?? []) {
      const tf = norm(raw);
      for (const c of contexts) {
        if (norm(c.timeframe) !== tf) continue;
        const ref = c.sourceRefs?.regimeAssessmentId;
        if (ref) {
          if (!sourceOwners.has(ref)) sourceOwners.set(ref, new Set());
          sourceOwners.get(ref)!.add(b.name);
        }
      }
    }
  }

  let count = 0;
  const acceptedTimeframes = new Set<string>();
  for (const b of bands) {
    const frames = [...new Set((b.summary?.timeframesPresent ?? []).map(norm).filter(Boolean))];
    let usable = 0;
    for (const tf of frames) {
      if ((owners.get(tf)?.size ?? 0) > 1) continue;
      const matches = contexts.filter((c) => norm(c.timeframe) === tf);
      let valid = true;
      for (const c of matches) {
        const ref = c.sourceRefs?.regimeAssessmentId;
        if (ref && (sourceOwners.get(ref)?.size ?? 0) > 1) {
          valid = false;
          reasons.push(`MTF_DUPLICATE_SOURCE_ACROSS_BANDS:${b.name}:${tf}`);
        }
        const boundUsable = cutoff != null && typeof c.tipOpenTimeSec === "number" && c.tipCandleState === "CLOSED"
          ? input.tipUsableUtcSec?.(tf, c.tipOpenTimeSec) ?? null
          : null;
        if (cutoff != null && boundUsable != null) {
          if (!Number.isFinite(cutoff) || boundUsable > cutoff) {
            valid = false;
            reasons.push(`MTF_AFTER_HISTORICAL_CUTOFF:${b.name}:${tf}`);
          }
        } else if (cutoff != null && c.tipTimebase === "UTC" && typeof c.tipOpenTimeSec === "number") {
          const duration = resolveTimeframeDurationSec(tf);
          const usableAt = c.tipCandleState === "CLOSED" && duration != null
            ? c.tipOpenTimeSec + duration
            : c.tipOpenTimeSec;
          if (!Number.isFinite(cutoff) || usableAt > cutoff) {
            valid = false;
            reasons.push(`MTF_AFTER_HISTORICAL_CUTOFF:${b.name}:${tf}`);
          }
        }
      }
      if (valid) {
        usable++;
        acceptedTimeframes.add(tf);
      }
    }
    // A band's published consensus cannot be reused if any of its contributing
    // timeframes is duplicated or unavailable at the historical cutoff.
    if (frames.length > 0 && usable === frames.length) count++;
    else if (frames.length === 0) reasons.push(`MTF_BAND_WITHOUT_TIMEFRAME:${b.name}`);
  }
  if (count > 0 && [...acceptedTimeframes].every((tf) => tf === norm(input.primaryTimeframe))) {
    reasons.push("MTF_ONLY_REPEATS_PRIMARY_TIMEFRAME");
    return { independentBandCount: 0, reasons: [...new Set(reasons)].sort() };
  }
  return { independentBandCount: count, reasons: [...new Set(reasons)].sort() };
}

/** Stable analytical MTF content. Request-dependent upstream identifiers remain provenance only. */
export function deepTechnicalMtfIdentityContent(mtf: MifMtfRelationshipsAssessment | null | undefined) {
  if (!mtf) return null;
  const sorted = (xs: readonly string[] | undefined) => [...new Set((xs ?? []).map(norm))].sort();
  const band = (s: MifMtfRelationshipsAssessment["higherSummary"] | undefined) => s ? {
    present: sorted(s.timeframesPresent),
    direction: s.consensusDirection ?? null,
  } : null;
  return {
    status: mtf.status ?? null,
    providerId: mtf.providerId ?? null,
    providerSymbol: String(mtf.providerSymbol || "").trim().toUpperCase(),
    higher: band(mtf.higherSummary),
    intermediate: band(mtf.intermediateSummary),
    lower: band(mtf.lowerSummary),
    conflicts: sorted([
      ...(mtf.directional?.opposingTimeframes ?? []),
      ...(mtf.conflicts?.disagreeingTimeframes ?? []),
    ]),
    contexts: (mtf.contexts ?? []).map((c) => ({
      timeframe: norm(c.timeframe),
      band: c.band,
      available: c.available,
      direction: c.direction,
      qualityStatus: c.qualityStatus ?? null,
    })).sort((a, b) => a.timeframe.localeCompare(b.timeframe) || String(a.band).localeCompare(String(b.band))),
  };
}
