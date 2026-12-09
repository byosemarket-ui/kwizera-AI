/**
 * Support / resistance zones from confirmed swings — market-structure-v1.
 *
 * Cluster confirmed swing prices within zoneToleranceRel * mid price.
 * Scale-aware via relative tolerance.
 * Empty / insufficient when fewer than 2 confirmed swings.
 *
 * BROKEN: confirmed close beyond zone (support below low; resistance above high).
 * STALE: no touch within staleZoneBars from last touch.
 *
 * HFM causal mode (options.mode === "causal"):
 * - Lifecycle scan begins at formation (last required confirmation index).
 * - Pre-formation intersections/breaks are excluded from post-formation lifecycle.
 * - Incomplete coverage from formation → UNKNOWN (no silent ACTIVE resurrection).
 * - Additive contact-episode / identity fields populated.
 */

import type {
  StructureCandle,
  StructureRuleParams,
  StructureSwing,
  StructureZone,
  ZoneKind,
} from "./types.js";
import { isStructureCandleClosed, priceScale } from "./validate.js";

/**
 * Browser-safe deterministic fingerprint (shared forex-structure is pulled into Vite desktop).
 * Not a cryptographic hash — used only for stable zone identity strings.
 */
function fnv1aHex(input: string, length = 24): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // Mix a second pass for longer hex without node:crypto.
  let h2 = 0x811c9dc5 ^ (h >>> 0);
  for (let i = 0; i < input.length; i += 1) {
    h2 ^= input.charCodeAt(i);
    h2 = Math.imul(h2, 0x01000193);
  }
  const a = (h >>> 0).toString(16).padStart(8, "0");
  const b = (h2 >>> 0).toString(16).padStart(8, "0");
  const c = ((h ^ h2) >>> 0).toString(16).padStart(8, "0");
  return `${a}${b}${c}`.slice(0, length);
}

export interface BuildStructureZonesOptions {
  /**
   * legacy (default): historical full-window scan from closedCount-scanBars.
   * causal: HFM formation-bound lifecycle + coverage UNKNOWN protection.
   */
  mode?: "legacy" | "causal";
  /** Provider/symbol/TF for revision identity hashing (causal). */
  identityContext?: {
    providerId?: string;
    providerSymbol?: string;
    timeframe?: string;
    clusteringRuleId?: string;
  };
}

interface ClusterSeed {
  swings: StructureSwing[];
  prices: number[];
}

function clusterSwings(
  swings: StructureSwing[],
  toleranceRel: number,
): ClusterSeed[] {
  if (swings.length === 0) return [];
  const sorted = [...swings].sort((a, b) => a.price - b.price);
  const clusters: ClusterSeed[] = [];
  let current: ClusterSeed = { swings: [sorted[0]!], prices: [sorted[0]!.price] };

  for (let i = 1; i < sorted.length; i += 1) {
    const swing = sorted[i]!;
    const mid =
      current.prices.reduce((s, p) => s + p, 0) / current.prices.length;
    const tol = toleranceRel * priceScale(mid);
    if (Math.abs(swing.price - mid) <= tol) {
      current.swings.push(swing);
      current.prices.push(swing.price);
    } else {
      clusters.push(current);
      current = { swings: [swing], prices: [swing.price] };
    }
  }
  clusters.push(current);
  return clusters;
}

function inferKind(swings: StructureSwing[]): ZoneKind {
  const highs = swings.filter((s) => s.kind === "HIGH").length;
  const lows = swings.filter((s) => s.kind === "LOW").length;
  if (highs > 0 && lows === 0) return "RESISTANCE";
  if (lows > 0 && highs === 0) return "SUPPORT";
  return "PIVOT";
}

function touchesZone(
  candle: StructureCandle,
  low: number,
  high: number,
): boolean {
  return candle.low <= high && candle.high >= low;
}

function stableHash(parts: Record<string, unknown>): string {
  return fnv1aHex(JSON.stringify(parts), 24);
}

function formationIndexFor(cluster: ClusterSeed): number {
  let max = 0;
  for (const s of cluster.swings) {
    const c =
      typeof s.confirmedAtIndex === "number" && Number.isFinite(s.confirmedAtIndex)
        ? s.confirmedAtIndex
        : s.index;
    if (c > max) max = c;
  }
  return max;
}

function parseCandleAvailableSec(candle: StructureCandle): number | null {
  if (typeof candle.availableAtUtcSec === "number" && Number.isFinite(candle.availableAtUtcSec)) {
    const v = candle.availableAtUtcSec;
    return v > 1_000_000_000_000 ? Math.floor(v / 1000) : Math.trunc(v);
  }
  if (typeof candle.availableAt === "number" && Number.isFinite(candle.availableAt)) {
    const v = candle.availableAt;
    return v > 1_000_000_000_000 ? Math.floor(v / 1000) : Math.trunc(v);
  }
  if (typeof candle.availableAt === "string" && candle.availableAt.trim()) {
    const ms = Date.parse(candle.availableAt);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  }
  return null;
}

/**
 * All required anchors must independently prove KNOWN finite usable time.
 * Missing legacy fields on any anchor prevent KNOWN status (no skip-and-max).
 */
function zoneUsableTimeSecFor(cluster: ClusterSeed): {
  usable: number | null;
  availabilityStatus: "KNOWN" | "UNKNOWN";
} {
  const times: number[] = [];
  for (const s of cluster.swings) {
    if (
      s.availabilityStatus === "KNOWN"
      && typeof s.evidenceUsableTime === "number"
      && Number.isFinite(s.evidenceUsableTime)
    ) {
      times.push(s.evidenceUsableTime);
      continue;
    }
    return { usable: null, availabilityStatus: "UNKNOWN" };
  }
  if (!times.length) {
    return { usable: null, availabilityStatus: "UNKNOWN" };
  }
  const usable = Math.max(...times);
  if (!Number.isFinite(usable)) {
    return { usable: null, availabilityStatus: "UNKNOWN" };
  }
  return { usable, availabilityStatus: "KNOWN" };
}

/**
 * Conservative post-formation eligibility without inventing intrabar ordering.
 * Formation-establishing candle (i === formationIndex) is never a prior reaction.
 * When zone usable time is KNOWN, require authority-backed close and revision
 * availability both at/after usable time; otherwise observation is ineligible
 * for confirmed post-formation contact/break accounting.
 */
function isPostFormationEligibleObservation(
  candle: StructureCandle,
  index: number,
  formationIndex: number,
  zoneUsableTimeSec: number | null,
  availabilityStatus: "KNOWN" | "UNKNOWN",
): { eligible: boolean; reason: string } {
  if (index < formationIndex) {
    return { eligible: false, reason: "PRE_FORMATION" };
  }
  // Formation-establishing confirmation candle is not a prior reaction to the zone.
  if (index === formationIndex) {
    return { eligible: false, reason: "FORMATION_ESTABLISHING_CANDLE" };
  }
  if (availabilityStatus !== "KNOWN" || zoneUsableTimeSec == null || !Number.isFinite(zoneUsableTimeSec)) {
    return { eligible: false, reason: "ZONE_USABLE_TIME_UNKNOWN" };
  }
  const closeSec =
    typeof candle.closeTimeSec === "number" && Number.isFinite(candle.closeTimeSec)
      ? candle.closeTimeSec
      : null;
  const availSec = parseCandleAvailableSec(candle);
  if (closeSec == null || availSec == null) {
    return { eligible: false, reason: "OBSERVATION_CLOSURE_OR_AVAILABILITY_MISSING" };
  }
  // Conservative: both closure and revision availability must be at/after usable time.
  if (closeSec < zoneUsableTimeSec || availSec < zoneUsableTimeSec) {
    return { eligible: false, reason: "PRE_USABLE_TIME" };
  }
  return { eligible: true, reason: "POST_FORMATION_ELIGIBLE" };
}

export function buildStructureZones(
  candles: StructureCandle[],
  closedCount: number,
  swings: StructureSwing[],
  params: StructureRuleParams,
  options?: BuildStructureZonesOptions,
): StructureZone[] {
  const mode = options?.mode ?? "legacy";
  const confirmed = swings
    .filter((s) => s.status === "CONFIRMED")
    .sort((a, b) => a.index - b.index);

  if (confirmed.length < 2) {
    return [];
  }

  const clusters = clusterSwings(confirmed, params.zoneToleranceRel);
  const lastClosedIndex = closedCount - 1;
  const zones: StructureZone[] = [];
  const windowScanStart = Math.max(0, closedCount - params.scanBars);

  for (let ci = 0; ci < clusters.length; ci += 1) {
    const cluster = clusters[ci]!;
    const low = Math.min(...cluster.prices);
    const high = Math.max(...cluster.prices);
    const mid = (low + high) / 2;
    const kind = inferKind(cluster.swings);
    const sourceSwingIds = cluster.swings.map((s) => s.id);
    const uniqueAnchorCount = new Set(sourceSwingIds).size;

    const formationIndex = formationIndexFor(cluster);
    const usable = zoneUsableTimeSecFor(cluster);

    // Legacy: full scan window (including pre-formation) — preserves historical behavior.
    // Causal: scan from max(window, formation) but only count time-eligible observations.
    const lifecycleStart =
      mode === "causal"
        ? Math.max(windowScanStart, formationIndex)
        : windowScanStart;

    let touchCount = 0;
    let rawOverlapCount = 0;
    let contactEpisodeCount = 0;
    let inEpisode = false;
    let lastTouchIndex = -1;
    let broken = false;
    let firstBreakIndex: number | null = null;
    let firstBreakOpenTimeSec: number | null = null;
    let observedGap = false;
    let missingObservationAuthority = false;
    let retainedKnownBreakOutsideWindow = false;

    for (let i = lifecycleStart; i < closedCount; i += 1) {
      const candle = candles[i]!;
      if (candle.observationGapAfter === true) {
        observedGap = true;
        if (inEpisode) inEpisode = false; // unresolved gap ends episode certainty
      }
      if (!isStructureCandleClosed(candle)) {
        if (inEpisode) inEpisode = false;
        continue;
      }

      if (mode === "legacy") {
        const hit = touchesZone(candle, low, high);
        if (hit) {
          touchCount += 1;
          rawOverlapCount += 1;
          lastTouchIndex = i;
          if (!inEpisode) {
            contactEpisodeCount += 1;
            inEpisode = true;
          }
        } else if (inEpisode) {
          inEpisode = false;
        }
        let isBreak = false;
        if (kind === "SUPPORT" || kind === "PIVOT") {
          if (candle.close < low) isBreak = true;
        }
        if (kind === "RESISTANCE" || kind === "PIVOT") {
          if (candle.close > high) isBreak = true;
        }
        if (isBreak) {
          broken = true;
          if (firstBreakIndex == null) {
            firstBreakIndex = i;
            firstBreakOpenTimeSec = candle.time;
          }
        }
        continue;
      }

      // Causal path — time-based post-formation eligibility.
      const eligibility = isPostFormationEligibleObservation(
        candle,
        i,
        formationIndex,
        usable.usable,
        usable.availabilityStatus,
      );
      if (!eligibility.eligible) {
        if (
          eligibility.reason === "OBSERVATION_CLOSURE_OR_AVAILABILITY_MISSING"
          && i > formationIndex
        ) {
          missingObservationAuthority = true;
        }
        if (inEpisode) inEpisode = false;
        continue;
      }

      const hit = touchesZone(candle, low, high);
      if (hit) {
        // Causal touchCount aliases eligible post-formation raw overlap (versioned semantics).
        touchCount += 1;
        rawOverlapCount += 1;
        lastTouchIndex = i;
        if (!inEpisode) {
          contactEpisodeCount += 1;
          inEpisode = true;
        }
      } else if (inEpisode) {
        inEpisode = false;
      }

      let isBreak = false;
      if (kind === "SUPPORT" || kind === "PIVOT") {
        if (candle.close < low) isBreak = true;
      }
      if (kind === "RESISTANCE" || kind === "PIVOT") {
        if (candle.close > high) isBreak = true;
      }
      if (isBreak) {
        broken = true;
        if (firstBreakIndex == null) {
          firstBreakIndex = i;
          firstBreakOpenTimeSec = candle.time;
        }
      }
    }

    // Coverage: formation must lie inside the scan, usable-time history must be
    // representable, and unresolved gaps / missing observation authority spoil completeness.
    const formationInsideWindow = formationIndex >= windowScanStart;
    const usableInsideWindow =
      usable.availabilityStatus !== "KNOWN"
      || usable.usable == null
      || (
        typeof candles[lifecycleStart]?.time === "number"
        && (
          // If usable time precedes the first scanned bar open, earlier history is truncated.
          usable.usable >= (candles[windowScanStart]?.time ?? Number.NEGATIVE_INFINITY)
          || formationIndex >= windowScanStart
        )
      );
    // When a prior known break index exists but now falls before the window, retain
    // UNKNOWN rather than ACTIVE (rolling amnesia protection). We cannot invent the
    // break back into the truncated window; coverage is incomplete.
    if (
      mode === "causal"
      && !broken
      && formationIndex < windowScanStart
    ) {
      retainedKnownBreakOutsideWindow = true;
    }
    const lifecycleCoverageComplete =
      mode === "legacy"
        ? true
        : formationInsideWindow
          && !observedGap
          && !missingObservationAuthority
          && usable.availabilityStatus === "KNOWN"
          && usable.usable != null
          && Number.isFinite(usable.usable)
          && usableInsideWindow
          && !retainedKnownBreakOutsideWindow;

    let status: StructureZone["status"] = "ACTIVE";
    if (broken) {
      status = "BROKEN";
    } else if (mode === "causal" && !lifecycleCoverageComplete) {
      // Incomplete history from formation — do not claim ACTIVE merely because
      // an earlier break left the truncated scan window.
      status = "UNKNOWN";
    } else if (
      lastTouchIndex >= 0
      && lastClosedIndex - lastTouchIndex >= params.staleZoneBars
    ) {
      status = "STALE";
    } else if (lastTouchIndex < 0 && confirmed[0]!.index >= 0) {
      const newestSource = Math.max(...cluster.swings.map((s) => s.index));
      if (lastClosedIndex - newestSource >= params.staleZoneBars) {
        status = "STALE";
      }
    }

    const logicalZoneId = stableHash({
      k: "logical-zone-v1",
      providerId: options?.identityContext?.providerId ?? null,
      providerSymbol: options?.identityContext?.providerSymbol ?? null,
      timeframe: options?.identityContext?.timeframe ?? null,
      clusteringRuleId:
        options?.identityContext?.clusteringRuleId
        ?? `greedy-mean-tol=${params.zoneToleranceRel}`,
      kind,
      anchors: [...sourceSwingIds].sort(),
    });
    const zoneRevisionId = stableHash({
      k: "zone-revision-v1",
      logicalZoneId,
      low,
      high,
      mid,
      kind,
      sourceSwingIds,
      sourceRevisions: cluster.swings.map((s) => s.sourceRevision ?? null),
      formationIndex,
      zoneUsableTimeSec: usable.usable,
    });

    const legacyId = `zone-${kind.toLowerCase()}-${ci}-${mid}`;

    zones.push({
      id: mode === "causal" ? `zone-${logicalZoneId.slice(0, 12)}` : legacyId,
      kind,
      low,
      high,
      mid,
      sourceSwingIds,
      touchCount,
      lastTouchIndex,
      status,
      evidence: [
        `Cluster of ${cluster.swings.length} confirmed swing(s)`,
        `bounds=[${low}, ${high}] mid=${mid}`,
        `toleranceRel=${params.zoneToleranceRel}`,
        `status=${status} touches=${touchCount}`,
        mode === "causal"
          ? `causal formationIndex=${formationIndex} coverage=${lifecycleCoverageComplete} episodes=${contactEpisodeCount}`
          : `mode=legacy`,
      ],
      logicalZoneId: mode === "causal" ? logicalZoneId : undefined,
      zoneRevisionId: mode === "causal" ? zoneRevisionId : undefined,
      formationIndex: mode === "causal" ? formationIndex : undefined,
      zoneUsableTimeSec: mode === "causal" ? usable.usable : undefined,
      availabilityStatus: mode === "causal" ? usable.availabilityStatus : undefined,
      rawOverlapCount: mode === "causal" ? rawOverlapCount : undefined,
      contactEpisodeCount: mode === "causal" ? contactEpisodeCount : undefined,
      uniqueAnchorCount: mode === "causal" ? uniqueAnchorCount : undefined,
      lifecycleCoverageComplete: mode === "causal" ? lifecycleCoverageComplete : undefined,
      firstBreakIndex: mode === "causal" ? firstBreakIndex : undefined,
      firstBreakOpenTimeSec: mode === "causal" ? firstBreakOpenTimeSec : undefined,
    });
  }

  // Prefer ACTIVE zones first, then by touch count; cap.
  // UNKNOWN ranks after STALE for publication preference.
  zones.sort((a, b) => {
    const rank = (s: StructureZone["status"]) =>
      s === "ACTIVE" ? 0 : s === "BROKEN" ? 1 : s === "STALE" ? 2 : 3;
    if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
    if (a.touchCount !== b.touchCount) return b.touchCount - a.touchCount;
    return a.mid - b.mid;
  });

  return zones.slice(0, params.maxZones);
}
