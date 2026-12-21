/**
 * Phase 12 Step 12.2 (P12-F001) — A9 causal evidence authority.
 *
 * The A9 assessment historically reported only an evaluation scope. It did not
 * prove which graph, quality, revisions and observations its detections depend
 * on, and it derived "current freshness" from a boolean that the production
 * pipeline never supplies. This module computes, from the exact closed series
 * and the bound A1 graph, a self-verifying proof of:
 *
 *  - the evaluation classification (LIVE vs HISTORICAL_AS_OF) and the cutoff;
 *  - the A1 graph identity and the exact ordered source dependencies;
 *  - the causal usable time of every detection (pivot windows, breakout /
 *    lifecycle event and every intervening CLOSED non-event).
 *
 * Occurrence, confirmation, availability and evaluation times stay separate.
 * Processing time is never used. Broker-domain timestamps are never treated as
 * UTC; only comparable UTC close and revision availability are accepted.
 */
import { createHash } from "node:crypto";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import { stableSerialize } from "../../quality/stable-identity.js";
import {
  parseRevisionAvailableAtSec,
  resolveComparableClose,
} from "../market-structure/evidence-availability.js";
import type { MifMarketStructureSwingGraph } from "../market-structure/swing-graph.js";
import type { MifChartPatternDetection, MifChartPatternQualityRef } from "./types.js";

export const MIF_PATTERN_CAUSAL_AUTHORITY_VERSION = "2.0.0" as const;

export const patternDigest = (value: unknown): string =>
  createHash("sha256").update(stableSerialize(value), "utf8").digest("hex");

export interface PatternCausalDependency {
  id: string;
  revision: number | null;
  authority: string | null;
  openUtc: number | null;
  closeUtc: number | null;
  available: number | null;
}

export interface PatternCausalDetection {
  detectionIdentity: string;
  patternIdentity: string | null;
  patternType: string;
  lifecycle: string;
  direction: string;
  structureInvalidated: boolean;
  pivotSwingIds: string[];
  eventIndex: number | null;
  usableUtc: number | null;
}

export interface PatternCausalAuthorityBody {
  version: typeof MIF_PATTERN_CAUSAL_AUTHORITY_VERSION;
  provider: "HFM_MT5";
  symbol: string;
  timeframe: string;
  evaluation: "LIVE" | "HISTORICAL_AS_OF" | null;
  cutoff: number | null;
  eligible: boolean;
  reasons: string[];
  status: string;
  graphVersion: string | null;
  graphIdentity: string | null;
  graphDigest: string | null;
  sourceDigest: string;
  quality: MifChartPatternQualityRef;
  detections: PatternCausalDetection[];
  usableUtc: number | null;
}

export type PatternCausalAuthority = PatternCausalAuthorityBody & { assessmentId: string };

function toDependency(c: MifCanonicalCandle, timeframe: string): PatternCausalDependency {
  const close = resolveComparableClose(c, timeframe);
  const meta = c as MifCanonicalCandle & {
    revisionAvailabilityAuthority?: string;
    materialRevisionId?: number;
    openTimeUtc?: number;
  };
  return {
    id: patternDigest(c),
    revision: typeof meta.materialRevisionId === "number" ? meta.materialRevisionId : null,
    authority: meta.revisionAvailabilityAuthority ?? null,
    openUtc: typeof meta.openTimeUtc === "number" && Number.isFinite(meta.openTimeUtc) ? meta.openTimeUtc : null,
    closeUtc:
      typeof close.comparableCloseUtcSec === "number" && Number.isFinite(close.comparableCloseUtcSec)
        ? close.comparableCloseUtcSec
        : null,
    available: parseRevisionAvailableAtSec(c),
  };
}

export function buildPatternCausalAuthority(input: {
  evaluation: "LIVE" | "HISTORICAL_AS_OF" | null;
  cutoff: number | null;
  providerSymbol: string;
  timeframe: string;
  /** Exactly the CLOSED series aligned with structure indices. */
  closedCandles: readonly MifCanonicalCandle[];
  graph: MifMarketStructureSwingGraph | null;
  swingLeft: number;
  detections: readonly MifChartPatternDetection[];
  qualityRef: MifChartPatternQualityRef;
  status: string;
  graphLineage: boolean;
  priorReasons?: readonly string[];
}): { authority: PatternCausalAuthority; usableByDetection: Map<string, number | null> } {
  const reasons: string[] = [...(input.priorReasons ?? [])];
  const strict = input.evaluation != null;
  const dependencies = input.closedCandles.map((c) => toDependency(c, input.timeframe));
  if (strict) {
    if (!input.graphLineage || !input.graph) reasons.push("GRAPH_AUTHORITY_UNAVAILABLE");
    if (input.cutoff == null || !Number.isFinite(input.cutoff)) reasons.push("CUTOFF_UNAVAILABLE");
    for (const d of dependencies) {
      if (
        d.available == null || d.closeUtc == null || d.openUtc == null
        || !["SYSTEM_FIRST_SEEN", "ENGINE3_MATERIAL_REVISION"].includes(d.authority ?? "")
        || d.available > (input.cutoff ?? 0) || d.closeUtc > (input.cutoff ?? 0)
      ) {
        reasons.push("REVISION_AUTHORITY_UNAVAILABLE");
        break;
      }
    }
  }
  const lastIndex = dependencies.length - 1;
  const usableByDetection = new Map<string, number | null>();
  const detections: PatternCausalDetection[] = input.detections.map((det) => {
    const pivotSwingIds = det.pivots.map((p) => p.swingId);
    let usable: number | null = null;
    let eventIndex: number | null = null;
    if (strict && input.graph && !reasons.includes("REVISION_AUTHORITY_UNAVAILABLE")) {
      let ok = true;
      let maxConfirm = -1;
      let acc = 0;
      for (const pivot of det.pivots) {
        const swing = input.graph.swings.find((s) => s.swingId === pivot.swingId);
        const end = swing?.confirmedAtIndex;
        if (
          !swing || swing.status !== "CONFIRMED" || swing.availabilityStatus !== "KNOWN"
          || end == null || !Number.isSafeInteger(end) || end > lastIndex || pivot.index < 0
        ) {
          ok = false;
          break;
        }
        maxConfirm = Math.max(maxConfirm, end);
        const from = Math.max(0, pivot.index - input.swingLeft);
        for (let i = from; i <= end; i += 1) {
          const dep = dependencies[i]!;
          acc = Math.max(acc, dep.available ?? 0, dep.closeUtc ?? 0);
        }
      }
      if (ok) {
        const openSec = det.confirmation?.candleOpenTimeSec ?? null;
        if (det.confirmation?.met && openSec != null) {
          const idx = input.closedCandles.findIndex((c) => c.openTimeSec === openSec);
          eventIndex = idx >= 0 ? idx : null;
        }
        // CONFIRMED is the first breakout event. Every other lifecycle (FORMING,
        // FAILED, INVALIDATED) is a statement about all CLOSED bars up to the cutoff.
        const throughEvent = det.lifecycle === "CONFIRMED";
        const through = throughEvent && eventIndex != null ? eventIndex : lastIndex;
        if (throughEvent && eventIndex == null) ok = false;
        if (through < maxConfirm) ok = false;
        for (let i = maxConfirm + 1; ok && i <= through; i += 1) {
          const dep = dependencies[i]!;
          acc = Math.max(acc, dep.available ?? 0, dep.closeUtc ?? 0);
        }
      }
      if (ok && acc > 0 && acc <= (input.cutoff ?? 0)) usable = acc;
      else reasons.push("DETECTION_USABLE_TIME_UNAVAILABLE");
    }
    usableByDetection.set(det.detectionIdentity, usable);
    return {
      detectionIdentity: det.detectionIdentity,
      patternIdentity: det.patternIdentity ?? null,
      patternType: det.patternType,
      lifecycle: det.lifecycle,
      direction: det.confirmation?.met ? det.confirmation.direction : "NONE",
      structureInvalidated: det.structureInvalidated === true,
      pivotSwingIds,
      eventIndex,
      usableUtc: usable,
    };
  });
  const uniqueReasons = [...new Set(reasons)].sort();
  const eligible = strict && uniqueReasons.length === 0 && ["VALID", "WARNING"].includes(input.status);
  const body: PatternCausalAuthorityBody = {
    version: MIF_PATTERN_CAUSAL_AUTHORITY_VERSION,
    provider: "HFM_MT5",
    symbol: input.providerSymbol,
    timeframe: input.timeframe,
    evaluation: input.evaluation,
    cutoff: input.cutoff,
    eligible,
    reasons: uniqueReasons,
    status: input.status,
    graphVersion: input.graph?.contractVersion ?? null,
    graphIdentity: input.graph?.graphIdentity ?? null,
    graphDigest: input.graph ? patternDigest(input.graph) : null,
    sourceDigest: patternDigest(dependencies),
    quality: input.qualityRef,
    detections,
    usableUtc: eligible
      ? detections.reduce<number | null>((m, d) => (d.usableUtc == null ? m : Math.max(m ?? 0, d.usableUtc)), null)
      : null,
  };
  return {
    authority: structuredClone({ ...body, assessmentId: "patauth:" + patternDigest(body) }),
    usableByDetection,
  };
}

export function verifiedPatternAuthority(a: PatternCausalAuthority | null | undefined): boolean {
  if (!a || a.provider !== "HFM_MT5" || a.version !== MIF_PATTERN_CAUSAL_AUTHORITY_VERSION) return false;
  const { assessmentId, ...body } = a;
  return assessmentId === "patauth:" + patternDigest(body);
}
