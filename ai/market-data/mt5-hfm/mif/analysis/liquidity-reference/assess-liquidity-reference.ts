/**
 * Phase 5D.6 — Liquidity Reference from confirmed swings / equal highs-lows.
 * MS-002: prefers canonical Market Structure swing graph; no silent redetect
 * when a graph is required or supplied invalid.
 * Price-structure only. Never claims resting stop orders or institutional pools.
 */
import { createHash } from "node:crypto";
import { classifyConfirmedSwings } from "../../../../../forex-structure/classify.js";
import { DEFAULT_STRUCTURE_PARAMS, mergeStructureParams } from "../../../../../forex-structure/params.js";
import { detectSwings } from "../../../../../forex-structure/swings.js";
import type { StructureRuleParams } from "../../../../../forex-structure/types.js";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import { stableSerialize } from "../../quality/stable-identity.js";
import type { MifStep1DataIntegrityAssessment } from "../../quality/types.js";
import { mifCandlesToStructureCandles } from "../adapter/mif-to-structure-candle.js";
import {
  evaluateMifAnalyticalQualityGate,
  type MifQualityGateSource,
} from "../quality/assessment-quality-gate.js";
import {
  MIF_STRUCTURE_CONFIRMED_ANCHOR_STATUSES,
  resolveStructureConfirmedAnchorGate,
} from "../quality/structure-confirmed-anchors.js";
import type { MifMarketStructureAssessment, MifStructureSwingRef } from "../market-structure/types.js";
import {
  validateCanonicalSwingGraphForConsumer,
  type MifCanonicalGraphRef,
  type MifStructureDerivationMode,
} from "../market-structure/swing-graph.js";
import {
  MIF_LIQUIDITY_REFERENCE_CONTRACT_ID,
  MIF_LIQUIDITY_REFERENCE_CONTRACT_VERSION,
  MIF_LIQUIDITY_REFERENCE_ENGINE_ID,
  MIF_LIQUIDITY_REFERENCE_ENGINE_VERSION,
  MIF_LIQUIDITY_REFERENCE_POLICY_ID,
  MIF_LIQUIDITY_REFERENCE_POLICY_VERSION,
} from "./contracts.js";
import type {
  MifLiquidityLifecycle,
  MifLiquidityReference,
  MifLiquidityReferenceAssessment,
  MifLiquidityReferenceStatus,
} from "./types.js";

const STALE_BARS = 80;

export interface AssessMifLiquidityReferenceInput {
  candles: readonly MifCanonicalCandle[];
  providerSymbol: string;
  timeframe: string;
  instrument?: MifCanonicalInstrument | null;
  quality:
    | { kind: "step1-data-integrity"; assessment: MifStep1DataIntegrityAssessment }
    | null;
  marketStructure?: MifMarketStructureAssessment | null;
  /**
   * MS-002 production flag: require a valid canonicalSwingGraph from marketStructure.
   * When true, missing/invalid graph fails closed (no silent redetect).
   */
  requireCanonicalGraph?: boolean;
  structureParams?: Partial<StructureRuleParams>;
  assessmentTimestamp?: string;
  assessmentId?: string;
}

function idHash(parts: Record<string, unknown>): string {
  return createHash("sha256").update(stableSerialize(parts)).digest("hex");
}

function observeTip(
  tip: MifCanonicalCandle | undefined,
  ref: MifLiquidityReference,
): NonNullable<MifLiquidityReferenceAssessment["tipObservation"]> {
  if (!tip) {
    return {
      excursion: "NONE",
      reclaim: "UNKNOWN",
      accepted: false,
      closeState: "UNKNOWN",
      againstReferenceId: ref.referenceId,
    };
  }
  const closeState = tip.candleState === "CLOSED" ? "CLOSED" : tip.candleState === "FORMING" ? "FORMING" : "UNKNOWN";
  const beyond =
    ref.refSide === "BUY_SIDE"
      ? tip.high > ref.price
      : tip.low < ref.price;
  const touch =
    tip.low <= ref.price && tip.high >= ref.price;
  const excursion = beyond ? "BEYOND" : touch ? "TOUCH" : "NONE";
  const reclaimed =
    beyond
    && (
      ref.refSide === "BUY_SIDE"
        ? tip.close < ref.price
        : tip.close > ref.price
    );
  const accepted =
    beyond
    && tip.candleState === "CLOSED"
    && (
      ref.refSide === "BUY_SIDE"
        ? tip.close > ref.price
        : tip.close < ref.price
    );
  return {
    excursion,
    reclaim: reclaimed ? "YES" : beyond ? "NO" : "UNKNOWN",
    accepted,
    closeState,
    againstReferenceId: ref.referenceId,
  };
}

function buildReferencesFromGraphSwings(
  swings: readonly MifStructureSwingRef[],
  tipIndex: number,
  tipCandle: MifCanonicalCandle | undefined,
): MifLiquidityReference[] {
  const references: MifLiquidityReference[] = [];
  for (const s of swings) {
    if (s.status !== "CONFIRMED") continue;
    let refType: MifLiquidityReference["refType"] =
      s.kind === "HIGH" ? "SWING_HIGH" : "SWING_LOW";
    if (s.classification === "EQUAL_HIGH") refType = "EQUAL_HIGH";
    if (s.classification === "EQUAL_LOW") refType = "EQUAL_LOW";

    const freshnessBars = tipIndex >= 0 ? Math.max(0, tipIndex - s.candleIndex) : 0;
    let lifecycle: MifLiquidityLifecycle = freshnessBars > STALE_BARS ? "STALE" : "ACTIVE";

    if (tipCandle && lifecycle === "ACTIVE") {
      const obs = observeTip(tipCandle, {
        referenceId: s.swingId,
        refType,
        refSide: s.kind === "HIGH" ? "BUY_SIDE" : "SELL_SIDE",
        price: s.price,
        sourceSwingIds: [s.swingId],
        confirmed: true,
        lifecycle: "ACTIVE",
        detectionOpenTimeSec: s.openTimeSec,
        freshnessBars,
        notes: "",
      });
      if (obs.accepted) lifecycle = "ACCEPTED_THROUGH";
      else if (obs.excursion === "BEYOND" && obs.reclaim === "YES") lifecycle = "RECLAIMED";
      else if (obs.excursion === "BEYOND") lifecycle = "SWEPT";
    }

    references.push({
      referenceId: s.swingId,
      refType,
      refSide: s.kind === "HIGH" ? "BUY_SIDE" : "SELL_SIDE",
      price: s.price,
      sourceSwingIds: [s.swingId],
      confirmed: true,
      lifecycle,
      detectionOpenTimeSec: s.openTimeSec,
      freshnessBars,
      notes: "price-structure reference only; doesNotClaimRestingOrders=true",
    });
  }
  return references;
}

export function assessMifLiquidityReference(
  input: AssessMifLiquidityReferenceInput,
): MifLiquidityReferenceAssessment {
  const providerSymbol = String(input.providerSymbol || "").trim().toUpperCase();
  const timeframe = String(input.timeframe || "").trim().toUpperCase();
  const assessmentTimestamp = input.assessmentTimestamp ?? new Date().toISOString();
  const params = mergeStructureParams(input.structureParams ?? DEFAULT_STRUCTURE_PARAMS);
  const instrument = input.instrument ?? null;

  const gate = evaluateMifAnalyticalQualityGate({
    quality: input.quality as MifQualityGateSource | null,
    allowedStatusesForConfirmedAnchors: MIF_STRUCTURE_CONFIRMED_ANCHOR_STATUSES,
  });
  const qualityRef = {
    sourceKind: gate.sourceKind,
    status: gate.qualityStatus,
    inputIdentity: gate.qualityInputIdentity,
    assessmentId: gate.qualityAssessmentId,
  };

  const empty = (
    status: MifLiquidityReferenceStatus,
    reason: string,
    derivationMode: MifStructureDerivationMode | null = null,
    canonicalGraphRef: MifCanonicalGraphRef | null = null,
  ): MifLiquidityReferenceAssessment => {
    const id = idHash({ providerSymbol, timeframe, status, reason });
    return {
      contractId: MIF_LIQUIDITY_REFERENCE_CONTRACT_ID,
      contractVersion: MIF_LIQUIDITY_REFERENCE_CONTRACT_VERSION,
      scope: "phase5d6-liquidity-reference",
      assessmentId: input.assessmentId ?? `lr:${id.slice(0, 16)}`,
      inputIdentity: id,
      providerId: MIF_PROVIDER_ID,
      providerSymbol,
      timeframe,
      instrument,
      policyId: MIF_LIQUIDITY_REFERENCE_POLICY_ID,
      policyVersion: MIF_LIQUIDITY_REFERENCE_POLICY_VERSION,
      engineId: MIF_LIQUIDITY_REFERENCE_ENGINE_ID,
      engineVersion: MIF_LIQUIDITY_REFERENCE_ENGINE_VERSION,
      assessmentTimestamp,
      status,
      references: [],
      primaryReference: null,
      tipObservation: null,
      derivationMode,
      canonicalGraphRef,
      qualityRef,
      diagnosticsSummary: reason,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalLiquidityInformationOnly: true,
      doesNotClaimRestingOrders: true,
    };
  };

  if (!providerSymbol || !timeframe) return empty("BLOCKED", "identity required");
  // MS-003: skip confirmed reference publication when DEGRADED / fail-closed.
  const anchorGate = resolveStructureConfirmedAnchorGate(gate);
  if (anchorGate.kind === "fail_closed") {
    return empty(anchorGate.status, anchorGate.reason);
  }
  if (anchorGate.kind === "withhold_confirmed") {
    return empty(anchorGate.status, anchorGate.reason);
  }

  const adapted = mifCandlesToStructureCandles({
    candles: input.candles,
    providerSymbol,
    timeframe,
  });
  if (adapted.blocking || !adapted.ok) {
    return empty("INSUFFICIENT_DATA", adapted.issues[0]?.message ?? "adapter blocked");
  }

  const tipIndex = adapted.closedCount - 1;
  const tipCandle = input.candles.length
    ? input.candles[input.candles.length - 1]
    : undefined;

  const suppliedGraph = input.marketStructure?.canonicalSwingGraph ?? null;
  const requireGraph = input.requireCanonicalGraph === true;
  let derivationMode: MifStructureDerivationMode;
  let canonicalGraphRef: MifCanonicalGraphRef | null = null;
  let references: MifLiquidityReference[];

  if (suppliedGraph || requireGraph) {
    // Preserve revision availability / timebase lineage from the exact caller candles.
    const byOpen = new Map(input.candles.map((c) => [c.openTimeSec, c]));
    const consumedClosed = adapted.structureCandles.slice(0, adapted.closedCount).map((c) => {
      const src = byOpen.get(c.time);
      return {
        time: c.time,
        openTimeSec: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        closeTimeSec: src?.closeTimeSec,
        isClosed: true,
        closed: true,
        candleState: "CLOSED" as const,
        availableAt: src?.availableAt ?? null,
        availableAtUtcSec: (src as { availableAtUtcSec?: number | null } | undefined)?.availableAtUtcSec ?? null,
        timebase: src?.timebase ?? null,
        timestampNormalizationStatus:
          (src as { timestampNormalizationStatus?: string | null } | undefined)?.timestampNormalizationStatus
          ?? null,
        brokerUtcOffsetSec:
          (src as { brokerUtcOffsetSec?: number | null } | undefined)?.brokerUtcOffsetSec ?? null,
        openTimeUtc: (src as { openTimeUtc?: number | null } | undefined)?.openTimeUtc ?? null,
        providerSymbol: src?.providerSymbol ?? providerSymbol,
        timeframe: src?.timeframe ?? timeframe,
      };
    });
    const validated = validateCanonicalSwingGraphForConsumer({
      graph: suppliedGraph,
      providerSymbol,
      timeframe,
      closedCount: adapted.closedCount,
      candles: consumedClosed,
      structureParams: params,
      qualityInputIdentity: gate.qualityInputIdentity,
      requireQualityEligible: true,
      requireTrustedSemantic: true,
    });
    if (!validated.ok) {
      return empty("BLOCKED", validated.reason);
    }
    references = buildReferencesFromGraphSwings(validated.graph.swings, tipIndex, tipCandle);
    derivationMode = "CANONICAL_GRAPH";
    canonicalGraphRef = {
      graphIdentity: validated.graph.graphIdentity,
      assessmentId: input.marketStructure?.assessmentId ?? "",
    };
  } else {
    // Standalone compatibility: recompute with existing capped detectSwings path.
    const swings = detectSwings(
      adapted.structureCandles,
      adapted.closedCount,
      params,
      false,
    );
    const classifications = classifyConfirmedSwings(swings, params);
    const classById = new Map(classifications.map((c) => [c.swingId, c]));
    references = [];
    for (const s of swings) {
      if (s.status !== "CONFIRMED") continue;
      const cls = classById.get(s.id);
      let refType: MifLiquidityReference["refType"] =
        s.kind === "HIGH" ? "SWING_HIGH" : "SWING_LOW";
      if (cls?.label === "EQUAL_HIGH") refType = "EQUAL_HIGH";
      if (cls?.label === "EQUAL_LOW") refType = "EQUAL_LOW";

      const freshnessBars = tipIndex >= 0 ? Math.max(0, tipIndex - s.index) : 0;
      let lifecycle: MifLiquidityLifecycle = freshnessBars > STALE_BARS ? "STALE" : "ACTIVE";

      if (tipCandle && lifecycle === "ACTIVE") {
        const obs = observeTip(tipCandle, {
          referenceId: s.id,
          refType,
          refSide: s.kind === "HIGH" ? "BUY_SIDE" : "SELL_SIDE",
          price: s.price,
          sourceSwingIds: [s.id],
          confirmed: true,
          lifecycle: "ACTIVE",
          detectionOpenTimeSec: s.time,
          freshnessBars,
          notes: "",
        });
        if (obs.accepted) lifecycle = "ACCEPTED_THROUGH";
        else if (obs.excursion === "BEYOND" && obs.reclaim === "YES") lifecycle = "RECLAIMED";
        else if (obs.excursion === "BEYOND") lifecycle = "SWEPT";
      }

      references.push({
        referenceId: s.id,
        refType,
        refSide: s.kind === "HIGH" ? "BUY_SIDE" : "SELL_SIDE",
        price: s.price,
        sourceSwingIds: [s.id],
        confirmed: true,
        lifecycle,
        detectionOpenTimeSec: s.time,
        freshnessBars,
        notes: "price-structure reference only; doesNotClaimRestingOrders=true",
      });
    }
    derivationMode = "RECOMPUTED_FALLBACK";
    canonicalGraphRef = null;
  }

  if (!references.length) {
    return empty(
      "INSUFFICIENT_DATA",
      "no confirmed swing liquidity references",
      derivationMode,
      canonicalGraphRef,
    );
  }

  // Prefer recent ACTIVE / RECLAIMED / SWEPT over STALE
  const ranked = [...references].sort((a, b) => {
    const rank = (l: MifLiquidityLifecycle) =>
      l === "ACTIVE" || l === "SWEPT" || l === "RECLAIMED" ? 0 : l === "STALE" ? 2 : 1;
    const d = rank(a.lifecycle) - rank(b.lifecycle);
    if (d !== 0) return d;
    return b.detectionOpenTimeSec - a.detectionOpenTimeSec;
  });
  const primaryReference = ranked[0]!;
  const tipObservation = observeTip(tipCandle, primaryReference);

  let status: MifLiquidityReferenceStatus = "VALID";
  if (gate.qualityStatus === "WARNING") status = "WARNING";
  if (gate.qualityStatus === "DEGRADED") status = "DEGRADED";
  if (primaryReference.lifecycle === "STALE") status = "WARNING";

  const id = idHash({
    contractId: MIF_LIQUIDITY_REFERENCE_CONTRACT_ID,
    providerSymbol,
    timeframe,
    refs: references.map((r) => r.referenceId),
    structureRef: input.marketStructure?.assessmentId ?? null,
    derivationMode,
    graphIdentity: canonicalGraphRef?.graphIdentity ?? null,
  });

  return {
    contractId: MIF_LIQUIDITY_REFERENCE_CONTRACT_ID,
    contractVersion: MIF_LIQUIDITY_REFERENCE_CONTRACT_VERSION,
    scope: "phase5d6-liquidity-reference",
    assessmentId: input.assessmentId ?? `lr:${id.slice(0, 16)}`,
    inputIdentity: id,
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    timeframe,
    instrument,
    policyId: MIF_LIQUIDITY_REFERENCE_POLICY_ID,
    policyVersion: MIF_LIQUIDITY_REFERENCE_POLICY_VERSION,
    engineId: MIF_LIQUIDITY_REFERENCE_ENGINE_ID,
    engineVersion: MIF_LIQUIDITY_REFERENCE_ENGINE_VERSION,
    assessmentTimestamp,
    status,
    references,
    primaryReference,
    tipObservation,
    derivationMode,
    canonicalGraphRef,
    qualityRef,
    diagnosticsSummary:
      `refs=${references.length}; primary=${primaryReference.referenceId}; lifecycle=${primaryReference.lifecycle}; derivation=${derivationMode}`,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalLiquidityInformationOnly: true,
    doesNotClaimRestingOrders: true,
  };
}
