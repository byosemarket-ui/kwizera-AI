/**
 * MS-002 / MS-008 — Canonical HFM Market Structure Swing Graph.
 * Full internal uncapped swing set for S/R and Liquidity reuse.
 * Does not replace published assessment.swings (maxSwings retention).
 * MS-008: preserves swing evidence arrays through graph conversion.
 */
import { createHash } from "node:crypto";
import { paramsRecord } from "../../../../../forex-structure/params.js";
import type { StructureRuleParams, StructureSwing } from "../../../../../forex-structure/types.js";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import { MIF_PROVIDER_ID, type MifProviderId } from "../../canonical/types.js";
import { stableSerialize } from "../../quality/stable-identity.js";
import { MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID } from "./contracts.js";
import {
  MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_ID,
  MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_VERSION,
  MIF_MARKET_STRUCTURE_SWING_GRAPH_IDENTITY_CONTRACT_VERSION,
  MIF_MARKET_STRUCTURE_SWING_GRAPH_SUPPORTED_CONTRACT_VERSIONS,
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

/** Ordered closed-candle openTimeSec + OHLC digest for graph input identity. */
export function computeCandleSeriesFingerprint(
  candles: readonly MifCanonicalCandle[],
  closedCount: number,
): string {
  const closed = candles
    .filter((c) => c.candleState === "CLOSED")
    .slice(0, Math.max(0, closedCount));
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
  candles: readonly MifCanonicalCandle[];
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
  const candleSeriesFingerprint = computeCandleSeriesFingerprint(input.candles, input.closedCount);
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
  candles: readonly MifCanonicalCandle[];
  structureParams: StructureRuleParams;
  qualityInputIdentity: string | null;
  /** When true, also require graph.qualityRef.status in VALID|WARNING. */
  requireQualityEligible?: boolean;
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
    };
  });
}
