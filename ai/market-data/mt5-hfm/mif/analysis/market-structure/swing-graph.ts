/**
 * MS-002 / MS-008 — Canonical HFM Market Structure Swing Graph.
 * Full internal uncapped swing set for S/R and Liquidity reuse.
 * Does not replace published assessment.swings (maxSwings retention).
 * MS-008: preserves swing evidence arrays through graph conversion.
 */
import { createHash } from "node:crypto";
import { classifyConfirmedSwings } from "../../../../../forex-structure/classify.js";
import { paramsRecord } from "../../../../../forex-structure/params.js";
import { detectSwings } from "../../../../../forex-structure/swings.js";
import type { StructureRuleParams, StructureSwing } from "../../../../../forex-structure/types.js";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import { MIF_PROVIDER_ID, type MifProviderId } from "../../canonical/types.js";
import { stableSerialize } from "../../quality/stable-identity.js";
import {
  computeConsumedSeriesContentIdentity,
  computeSwingSemanticDigest,
  verifySwingSemanticsAgainstConsumedCandles,
} from "../observation-identity.js";
import { MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID } from "./contracts.js";
import { resolveSwingEvidenceAvailability } from "./evidence-availability.js";
import {
  MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_ID,
  MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_VERSION,
  MIF_MARKET_STRUCTURE_SWING_GRAPH_IDENTITY_CONTRACT_VERSION,
  MIF_MARKET_STRUCTURE_SWING_GRAPH_SUPPORTED_CONTRACT_VERSIONS,
  MIF_MARKET_STRUCTURE_SWING_GRAPH_TRUSTED_SEMANTIC_VERSIONS,
} from "./swing-graph-contracts.js";
import type { MifStructureSwingRef } from "./types.js";

export type MifStructureDerivationMode = "CANONICAL_GRAPH" | "RECOMPUTED_FALLBACK";

export interface MifCanonicalSwingGraphQualityRef {
  sourceKind: string | null;
  status: string;
  inputIdentity: string | null;
  assessmentId: string | null;
}

export interface MifMarketStructureSwingGraph {
  contractId: typeof MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_ID;
  /** Written as 1.1.0; 1.0.0 remains readable. */
  contractVersion: (typeof MIF_MARKET_STRUCTURE_SWING_GRAPH_SUPPORTED_CONTRACT_VERSIONS)[number];
  graphIdentity: string;
  /** Candle/params/quality input identity — distinct from MS assessment inputIdentity. */
  inputIdentity: string;
  providerId: MifProviderId;
  providerSymbol: string;
  timeframe: string;
  causalRuleId: typeof MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID;
  qualityRef: MifCanonicalSwingGraphQualityRef;
  structureParamsFingerprint: string;
  closedCount: number;
  /** Full internal uncapped swing collection (not publish-capped). */
  swings: readonly MifStructureSwingRef[];
  /**
   * P02-F001/F003 — digest of the exact ordered closed series consumed by swings.
   * Absent on pre-1.2.0 graphs (legacy readback only).
   */
  consumedSeriesContentIdentity?: string | null;
  /**
   * P02-F003 — semantic digest of swing payload (kind/price/status/confirmation/prior).
   * Absent on pre-1.2.0 graphs.
   */
  semanticDigest?: string | null;
}

export interface MifCanonicalGraphRef {
  graphIdentity: string;
  assessmentId: string;
}

export type CanonicalSwingGraphValidationResult =
  | { ok: true; graph: MifMarketStructureSwingGraph }
  | { ok: false; reason: string };

function sha256(parts: Record<string, unknown>): string {
  return createHash("sha256").update(stableSerialize(parts), "utf8").digest("hex");
}

/**
 * Ordered closed-series OHLC digest for graph input identity.
 * Prefer passing the exact adapted/consumed closed rows (P02-F001).
 * Legacy overload: when `closedCount` is supplied with canonical candles, take the first
 * N CLOSED rows — callers must not mix adapter closedCount with unadapted candle arrays.
 */
export function computeCandleSeriesFingerprint(
  candles: readonly MifCanonicalCandle[] | readonly {
    openTimeSec?: number;
    time?: number;
    open: number;
    high: number;
    low: number;
    close: number;
    candleState?: string;
    isClosed?: boolean;
    closed?: boolean;
  }[],
  closedCount?: number,
): string {
  const mapped = candles.map((c) => {
    const openTimeSec =
      typeof (c as { openTimeSec?: number }).openTimeSec === "number"
        ? (c as { openTimeSec: number }).openTimeSec
        : typeof (c as { time?: number }).time === "number"
          ? (c as { time: number }).time
          : 0;
    return {
      openTimeSec,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      candleState: (c as { candleState?: string }).candleState,
      isClosed: (c as { isClosed?: boolean }).isClosed,
      closed: (c as { closed?: boolean }).closed,
    };
  });
  let closed = mapped.filter((c) => {
    if (c.isClosed === true || c.closed === true) return true;
    return String(c.candleState || "").toUpperCase() === "CLOSED";
  });
  if (typeof closedCount === "number" && Number.isFinite(closedCount)) {
    closed = closed.slice(0, Math.max(0, closedCount));
  }
  return sha256({
    count: closed.length,
    series: closed.map((c) => ({
      openTimeSec: c.openTimeSec,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    })),
  });
}

export function computeStructureParamsFingerprint(params: StructureRuleParams): string {
  return sha256(paramsRecord(params));
}

export function computeSwingGraphInputIdentity(input: {
  providerId: MifProviderId;
  providerSymbol: string;
  timeframe: string;
  closedCount: number;
  candleSeriesFingerprint: string;
  structureParamsFingerprint: string;
  qualityInputIdentity: string | null;
}): string {
  return sha256({
    providerId: input.providerId,
    providerSymbol: String(input.providerSymbol || "").trim().toUpperCase(),
    timeframe: String(input.timeframe || "").trim().toUpperCase(),
    closedCount: input.closedCount,
    candleSeriesFingerprint: input.candleSeriesFingerprint,
    structureParamsFingerprint: input.structureParamsFingerprint,
    qualityInputIdentity: input.qualityInputIdentity,
  });
}

export function computeSwingGraphIdentity(input: {
  inputIdentity: string;
  causalRuleId: string;
  swingIds: readonly string[];
}): string {
  // Identity formula pinned to MS-002 baseline version (additive bumps must not churn).
  return sha256({
    contractId: MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_ID,
    contractVersion: MIF_MARKET_STRUCTURE_SWING_GRAPH_IDENTITY_CONTRACT_VERSION,
    inputIdentity: input.inputIdentity,
    causalRuleId: input.causalRuleId,
    swingIds: [...input.swingIds],
  });
}

export function buildCanonicalSwingGraph(input: {
  providerSymbol: string;
  timeframe: string;
  closedCount: number;
  /**
   * Exact series used for fingerprinting. Prefer adapted/consumed closed rows (StructureCandle
   * or MifCanonicalCandle). Do not pass a larger unadapted array with a smaller closedCount.
   */
  candles: readonly MifCanonicalCandle[] | readonly {
    openTimeSec?: number;
    time?: number;
    open: number;
    high: number;
    low: number;
    close: number;
    candleState?: string;
    isClosed?: boolean;
    closed?: boolean;
  }[];
  structureParams: StructureRuleParams;
  qualityRef: MifCanonicalSwingGraphQualityRef;
  /** Full internal mapped swings (uncapped). */
  swingsFull: readonly MifStructureSwingRef[];
  causalRuleId?: typeof MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID;
}): MifMarketStructureSwingGraph {
  const providerSymbol = String(input.providerSymbol || "").trim().toUpperCase();
  const timeframe = String(input.timeframe || "").trim().toUpperCase();
  const causalRuleId = input.causalRuleId ?? MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID;
  const structureParamsFingerprint = computeStructureParamsFingerprint(input.structureParams);
  // Fingerprint the exact consumed closed prefix (no silent raw CLOSED reselection).
  const candleSeriesFingerprint = computeCandleSeriesFingerprint(input.candles, input.closedCount);
  const consumedRows = input.candles
    .map((c) => ({
      openTimeSec:
        typeof (c as { openTimeSec?: number }).openTimeSec === "number"
          ? (c as { openTimeSec: number }).openTimeSec
          : typeof (c as { time?: number }).time === "number"
            ? (c as { time: number }).time
            : 0,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      candleState: (c as { candleState?: string }).candleState,
      isClosed: (c as { isClosed?: boolean }).isClosed,
      closed: (c as { closed?: boolean }).closed,
    }))
    .filter((c) => c.isClosed === true || c.closed === true || String(c.candleState || "").toUpperCase() === "CLOSED")
    .slice(0, Math.max(0, input.closedCount));
  const consumedSeriesContentIdentity = computeConsumedSeriesContentIdentity(consumedRows, {
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    timeframe,
  });
  const semanticDigest = computeSwingSemanticDigest(input.swingsFull);
  const inputIdentity = computeSwingGraphInputIdentity({
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    timeframe,
    closedCount: input.closedCount,
    candleSeriesFingerprint,
    structureParamsFingerprint,
    qualityInputIdentity: input.qualityRef.inputIdentity,
  });
  const swingIds = input.swingsFull.map((s) => s.swingId);
  const graphIdentity = computeSwingGraphIdentity({
    inputIdentity,
    causalRuleId,
    swingIds,
  });
  return {
    contractId: MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_ID,
    contractVersion: MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_VERSION,
    graphIdentity,
    inputIdentity,
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    timeframe,
    causalRuleId,
    qualityRef: {
      sourceKind: input.qualityRef.sourceKind,
      status: input.qualityRef.status,
      inputIdentity: input.qualityRef.inputIdentity,
      assessmentId: input.qualityRef.assessmentId,
    },
    structureParamsFingerprint,
    closedCount: input.closedCount,
    swings: input.swingsFull,
    consumedSeriesContentIdentity,
    semanticDigest,
  };
}

/**
 * Strict consumer validation for canonical graph reuse.
 * Does not replace MS-003 gate — qualityRef is provenance; eligibility checked here
 * against VALID|WARNING only (same confirmed-anchor allow-list).
 */
export function validateCanonicalSwingGraphForConsumer(input: {
  graph: MifMarketStructureSwingGraph | null | undefined;
  providerSymbol: string;
  timeframe: string;
  closedCount: number;
  candles: readonly MifCanonicalCandle[] | readonly {
    openTimeSec?: number;
    time?: number;
    open: number;
    high: number;
    low: number;
    close: number;
    candleState?: string;
    isClosed?: boolean;
    closed?: boolean;
  }[];
  structureParams: StructureRuleParams;
  qualityInputIdentity: string | null;
  /** When true, also require graph.qualityRef.status in VALID|WARNING. */
  requireQualityEligible?: boolean;
  /**
   * When true (default), require 1.2.0+ semantic/consumed-series binding and swing↔candle membership.
   * Legacy 1.0.0/1.1.0 graphs remain readable but are not trusted for strict canonical reuse.
   */
  requireTrustedSemantic?: boolean;
  /**
   * P02-DEP-GRAPH-ASOF — consumer analytical cutoff (unix sec).
   * When set with requireAsOfApplicability, reject graphs whose swings/confirmations
   * require evidence after the cutoff (later graph used at earlier analysis).
   */
  consumerAsOfSec?: number | null;
  requireAsOfApplicability?: boolean;
}): CanonicalSwingGraphValidationResult {
  const graph = input.graph;
  if (!graph) {
    return { ok: false, reason: "CANONICAL_GRAPH_REQUIRED" };
  }
  if (graph.contractId !== MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_ID) {
    return { ok: false, reason: "CANONICAL_GRAPH_CONTRACT_ID_MISMATCH" };
  }
  if (
    !(MIF_MARKET_STRUCTURE_SWING_GRAPH_SUPPORTED_CONTRACT_VERSIONS as readonly string[])
      .includes(String(graph.contractVersion || ""))
  ) {
    return { ok: false, reason: "CANONICAL_GRAPH_CONTRACT_VERSION_MISMATCH" };
  }
  if (graph.providerId !== MIF_PROVIDER_ID) {
    return { ok: false, reason: "CANONICAL_GRAPH_PROVIDER_MISMATCH" };
  }
  const providerSymbol = String(input.providerSymbol || "").trim().toUpperCase();
  const timeframe = String(input.timeframe || "").trim().toUpperCase();
  if (graph.providerSymbol !== providerSymbol) {
    return { ok: false, reason: "CANONICAL_GRAPH_SYMBOL_MISMATCH" };
  }
  if (graph.timeframe !== timeframe) {
    return { ok: false, reason: "CANONICAL_GRAPH_TIMEFRAME_MISMATCH" };
  }
  if (graph.causalRuleId !== MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID) {
    return { ok: false, reason: "CANONICAL_GRAPH_CAUSAL_RULE_MISMATCH" };
  }
  if (graph.closedCount !== input.closedCount) {
    return { ok: false, reason: "CANONICAL_GRAPH_CLOSED_COUNT_MISMATCH" };
  }
  const expectedParamsFp = computeStructureParamsFingerprint(input.structureParams);
  if (graph.structureParamsFingerprint !== expectedParamsFp) {
    return { ok: false, reason: "CANONICAL_GRAPH_PARAMS_FINGERPRINT_MISMATCH" };
  }
  const candleFp = computeCandleSeriesFingerprint(input.candles, input.closedCount);
  const expectedInputIdentity = computeSwingGraphInputIdentity({
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    timeframe,
    closedCount: input.closedCount,
    candleSeriesFingerprint: candleFp,
    structureParamsFingerprint: expectedParamsFp,
    qualityInputIdentity: input.qualityInputIdentity,
  });
  if (graph.inputIdentity !== expectedInputIdentity) {
    return { ok: false, reason: "CANONICAL_GRAPH_INPUT_IDENTITY_MISMATCH" };
  }
  const expectedGraphIdentity = computeSwingGraphIdentity({
    inputIdentity: graph.inputIdentity,
    causalRuleId: graph.causalRuleId,
    swingIds: graph.swings.map((s) => s.swingId),
  });
  if (graph.graphIdentity !== expectedGraphIdentity) {
    return { ok: false, reason: "CANONICAL_GRAPH_IDENTITY_MISMATCH" };
  }
  if (input.requireQualityEligible !== false) {
    const q = String(graph.qualityRef?.status || "").toUpperCase();
    if (q !== "VALID" && q !== "WARNING") {
      return { ok: false, reason: `CANONICAL_GRAPH_QUALITY_INELIGIBLE:${q || "UNKNOWN"}` };
    }
  }

  // P02-DEP-GRAPH-ASOF: fail closed when applicability is required but cutoff is missing/invalid.
  // P09-F025: consumerAsOfSec is UTC. Swing open/confirm/usable times are structure-domain
  // (often broker openTimeSec). When candles carry openTimeUtc, compare in UTC — otherwise
  // broker tip opens falsely trip PIVOT_AFTER_CUTOFF against a UTC cutoff.
  if (input.requireAsOfApplicability) {
    const asOf = input.consumerAsOfSec;
    if (asOf == null || !Number.isFinite(asOf)) {
      return { ok: false, reason: "CANONICAL_GRAPH_ASOF_REQUIRED_INVALID" };
    }
    const structureTimeToUtc = (structureTimeSec: number): number => {
      const hit = input.candles.find((c) => c.openTimeSec === structureTimeSec);
      const hitUtc =
        hit && typeof (hit as { openTimeUtc?: number | null }).openTimeUtc === "number"
          ? (hit as { openTimeUtc: number }).openTimeUtc
          : null;
      if (hitUtc != null && Number.isFinite(hitUtc)) return hitUtc;
      const sample = input.candles.find((c) => {
        const u = (c as { openTimeUtc?: number | null }).openTimeUtc;
        return typeof c.openTimeSec === "number" && typeof u === "number" && Number.isFinite(u);
      });
      if (sample) {
        const openUtc = (sample as { openTimeUtc: number }).openTimeUtc;
        const offset = sample.openTimeSec - openUtc;
        if (Number.isFinite(offset)) return structureTimeSec - offset;
      }
      return structureTimeSec;
    };
    for (const s of graph.swings) {
      if (typeof s.openTimeSec === "number" && structureTimeToUtc(s.openTimeSec) > asOf) {
        return { ok: false, reason: `CANONICAL_GRAPH_ASOF_PIVOT_AFTER_CUTOFF:${s.swingId}` };
      }
      if (
        s.status === "CONFIRMED"
        && typeof s.confirmedAtOpenTimeSec === "number"
        && structureTimeToUtc(s.confirmedAtOpenTimeSec) > asOf
      ) {
        return { ok: false, reason: `CANONICAL_GRAPH_ASOF_CONFIRM_AFTER_CUTOFF:${s.swingId}` };
      }
      if (
        typeof s.evidenceUsableTime === "number"
        && structureTimeToUtc(s.evidenceUsableTime) > asOf
      ) {
        return { ok: false, reason: `CANONICAL_GRAPH_ASOF_USABLE_AFTER_CUTOFF:${s.swingId}` };
      }
    }
  }

  const requireTrusted = input.requireTrustedSemantic !== false;
  const trustedVersion = (MIF_MARKET_STRUCTURE_SWING_GRAPH_TRUSTED_SEMANTIC_VERSIONS as readonly string[])
    .includes(String(graph.contractVersion || ""));
  if (requireTrusted && !trustedVersion) {
    return { ok: false, reason: "CANONICAL_GRAPH_LEGACY_UNTRUSTED_SEMANTIC" };
  }
  if (trustedVersion || requireTrusted) {
    const consumedRows = input.candles
      .map((c) => ({
        openTimeSec:
          typeof (c as { openTimeSec?: number }).openTimeSec === "number"
            ? (c as { openTimeSec: number }).openTimeSec
            : typeof (c as { time?: number }).time === "number"
              ? (c as { time: number }).time
              : 0,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        closeTimeSec: (c as { closeTimeSec?: number }).closeTimeSec,
        candleState: (c as { candleState?: string }).candleState,
        isClosed: (c as { isClosed?: boolean }).isClosed,
        closed: (c as { closed?: boolean }).closed,
        availableAt: (c as { availableAt?: unknown }).availableAt,
        availableAtUtcSec: (c as { availableAtUtcSec?: unknown }).availableAtUtcSec,
        timebase: (c as { timebase?: string | null }).timebase,
        timestampNormalizationStatus:
          (c as { timestampNormalizationStatus?: string | null }).timestampNormalizationStatus,
        brokerUtcOffsetSec: (c as { brokerUtcOffsetSec?: number | null }).brokerUtcOffsetSec,
        openTimeUtc: (c as { openTimeUtc?: number | null }).openTimeUtc,
        providerSymbol: (c as { providerSymbol?: string | null }).providerSymbol,
        timeframe: (c as { timeframe?: string | null }).timeframe,
      }))
      .filter((c) => c.isClosed === true || c.closed === true || String(c.candleState || "").toUpperCase() === "CLOSED")
      .slice(0, Math.max(0, input.closedCount));
    const expectedConsumed = computeConsumedSeriesContentIdentity(consumedRows, {
      providerId: MIF_PROVIDER_ID,
      providerSymbol,
      timeframe,
    });
    if (!graph.consumedSeriesContentIdentity || graph.consumedSeriesContentIdentity !== expectedConsumed) {
      return { ok: false, reason: "CANONICAL_GRAPH_CONSUMED_SERIES_MISMATCH" };
    }
    // Independent semantic verification against caller candles — not a graph-only checksum.
    const semantics = verifySwingSemanticsAgainstConsumedCandles({
      swings: graph.swings,
      candles: consumedRows,
    });
    if (!semantics.ok) {
      return { ok: false, reason: semantics.reason };
    }
    // Deterministic reconstruction from independent candles (trusted producer boundary).
    const structureCandles = consumedRows.map((c) => ({
      time: c.openTimeSec,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      isClosed: true,
    }));
    const rebuilt = detectSwings(
      structureCandles,
      input.closedCount,
      input.structureParams,
      false,
      { skipMaxSwingsCap: true },
    );
    const rebuiltClass = new Map(
      classifyConfirmedSwings(rebuilt, input.structureParams).map((c) => [c.swingId, c]),
    );
    const rebuiltById = new Map(rebuilt.map((s) => [s.id, s]));
    if (rebuilt.length !== graph.swings.length) {
      return { ok: false, reason: "CANONICAL_GRAPH_REBUILD_COUNT_MISMATCH" };
    }
    const structureOpenTimes = consumedRows.map((c) => c.openTimeSec);
    for (const g of graph.swings) {
      const r = rebuiltById.get(g.swingId);
      if (!r) {
        return { ok: false, reason: `CANONICAL_GRAPH_REBUILD_SWING_MISSING:${g.swingId}` };
      }
      if (r.kind !== g.kind || r.index !== g.candleIndex || r.time !== g.openTimeSec) {
        return { ok: false, reason: `CANONICAL_GRAPH_REBUILD_PIVOT_MISMATCH:${g.swingId}` };
      }
      if (Math.abs(r.price - g.price) > 1e-9) {
        return { ok: false, reason: `CANONICAL_GRAPH_REBUILD_PRICE_MISMATCH:${g.swingId}` };
      }
      const rStatus =
        r.status === "CONFIRMED"
          ? "CONFIRMED"
          : r.status === "PROVISIONAL"
            ? "PROVISIONAL"
            : "UNCONFIRMED";
      if (rStatus !== g.status) {
        return { ok: false, reason: `CANONICAL_GRAPH_REBUILD_STATUS_MISMATCH:${g.swingId}` };
      }
      if (rStatus === "CONFIRMED") {
        if ((r.confirmedAtIndex ?? null) !== (g.confirmedAtIndex ?? null)) {
          return { ok: false, reason: `CANONICAL_GRAPH_REBUILD_CONFIRM_INDEX:${g.swingId}` };
        }
        if ((r.confirmedAtTime ?? null) !== (g.confirmedAtOpenTimeSec ?? null)) {
          return { ok: false, reason: `CANONICAL_GRAPH_REBUILD_CONFIRM_TIME:${g.swingId}` };
        }
      }
      const cls = rebuiltClass.get(g.swingId);
      const expectedLabel = cls?.label ?? null;
      if ((g.classification ?? null) !== expectedLabel) {
        return { ok: false, reason: `CANONICAL_GRAPH_REBUILD_CLASSIFICATION:${g.swingId}` };
      }
      if ((g.priorSwingId ?? null) !== (cls?.priorSwingId ?? null)) {
        return { ok: false, reason: `CANONICAL_GRAPH_REBUILD_PRIOR:${g.swingId}` };
      }
      // Independent availability / lineage against trusted candles — recomputed
      // digest alone must not authorize forged KNOWN availability or revisions.
      const expectedAvail = resolveSwingEvidenceAvailability({
        status: rStatus,
        pivotIndex: r.index,
        pivotOpenTimeSec: r.time,
        confirmedAtIndex: typeof r.confirmedAtIndex === "number" ? r.confirmedAtIndex : null,
        confirmedAtOpenTimeSec: typeof r.confirmedAtTime === "number" ? r.confirmedAtTime : null,
        swingLeft: input.structureParams.swingLeft,
        swingRight: input.structureParams.swingRight,
        timeframe,
        candlesByIndex: consumedRows as unknown as MifCanonicalCandle[],
        structureOpenTimes,
      });
      if ((g.availabilityStatus ?? "UNKNOWN") !== expectedAvail.availabilityStatus) {
        return { ok: false, reason: `CANONICAL_GRAPH_AVAILABILITY_MISMATCH:${g.swingId}` };
      }
      if ((g.evidenceUsableTime ?? null) !== expectedAvail.evidenceUsableTime) {
        return { ok: false, reason: `CANONICAL_GRAPH_USABLE_TIME_MISMATCH:${g.swingId}` };
      }
      if ((g.sourceRevision ?? null) !== expectedAvail.sourceRevision) {
        return { ok: false, reason: `CANONICAL_GRAPH_SOURCE_REVISION_MISMATCH:${g.swingId}` };
      }
      if ((g.confirmationCloseTime ?? null) !== expectedAvail.confirmationCloseTime) {
        return { ok: false, reason: `CANONICAL_GRAPH_CONFIRM_CLOSE_MISMATCH:${g.swingId}` };
      }
    }
    // Digest must still match producer encoding (catches silent field mutation + recomputed digest).
    const expectedSemantic = computeSwingSemanticDigest(graph.swings);
    if (!graph.semanticDigest || graph.semanticDigest !== expectedSemantic) {
      return { ok: false, reason: "CANONICAL_GRAPH_SEMANTIC_DIGEST_MISMATCH" };
    }
  }
  return { ok: true, graph };
}

/** Map graph swings to forex-structure StructureSwing for zone builders. */
export function graphSwingsToStructureSwings(
  swings: readonly MifStructureSwingRef[],
): StructureSwing[] {
  return swings.map((s) => {
    const status =
      s.status === "CONFIRMED"
        ? "CONFIRMED"
        : s.status === "PROVISIONAL"
          ? "PROVISIONAL"
          : "PROVISIONAL";
    // MS-008: pass through original evidence; do not wipe to [].
    // Legacy graph swings without evidence → empty array (absent, not fabricated).
    const evidence = Array.isArray(s.evidence) ? [...s.evidence] : [];
    // P02-DEP-SWING-AVAIL: preserve availability / revision lineage for causal zones.
    // Do not invent KNOWN availability when graph fields are absent.
    return {
      id: s.swingId,
      kind: s.kind,
      price: s.price,
      time: s.openTimeSec,
      index: s.candleIndex,
      status,
      confirmedAtIndex: s.confirmedAtIndex,
      confirmedAtTime: s.confirmedAtOpenTimeSec,
      evidence,
      sourceRevision: s.sourceRevision ?? null,
      confirmationCloseTime: s.confirmationCloseTime ?? null,
      availableTime: s.availableTime ?? null,
      evidenceUsableTime: s.evidenceUsableTime ?? null,
      availabilityStatus: (s.availabilityStatus as "KNOWN" | "UNKNOWN" | null | undefined) ?? null,
      timebaseAuthority: s.timebaseAuthority ?? null,
      availabilityReasonCodes: Array.isArray(s.availabilityReasonCodes)
        ? [...s.availabilityReasonCodes]
        : null,
    };
  });
}
