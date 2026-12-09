/**
 * Liquidity Reference Engine (A3) — Phase 5D.6 / MP4 Phase 4 Step 4.2.
 * Prefers canonical Market Structure swing graph; no silent redetect when required.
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
import { computeObservationRevisionKey } from "../observation-identity.js";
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
  parseRevisionAvailableAtSec,
  resolveComparableClose,
} from "../market-structure/evidence-availability.js";
import {
  MIF_LIQUIDITY_REFERENCE_CONTRACT_ID,
  MIF_LIQUIDITY_REFERENCE_CONTRACT_VERSION,
  MIF_LIQUIDITY_REFERENCE_ENGINE_ID,
  MIF_LIQUIDITY_REFERENCE_ENGINE_VERSION,
  MIF_LIQUIDITY_REFERENCE_POLICY_ID,
  MIF_LIQUIDITY_REFERENCE_POLICY_VERSION,
} from "./contracts.js";
import type {
  MifLiquidityCloseState,
  MifLiquidityExcursion,
  MifLiquidityLifecycle,
  MifLiquidityReference,
  MifLiquidityReferenceAssessment,
  MifLiquidityReferenceStatus,
  MifLiquiditySweepEvent,
  MifLiquidityTipObservation,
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
  /** When true (default for requireCanonicalGraph), enforce consumer as-of applicability. */
  requireAsOfApplicability?: boolean;
  structureParams?: Partial<StructureRuleParams>;
  assessmentTimestamp?: string;
  assessmentId?: string;
}

function idHash(parts: Record<string, unknown>): string {
  return createHash("sha256").update(stableSerialize(parts)).digest("hex");
}

function closeStateOf(tip: MifCanonicalCandle | undefined): MifLiquidityCloseState {
  if (!tip) return "UNKNOWN";
  if (tip.candleState === "CLOSED") return "CLOSED";
  if (tip.candleState === "FORMING") return "FORMING";
  return "UNKNOWN";
}

/**
 * C27 — side-specific observation (P04-F006 / F011 / F027).
 * FORMING may produce provisional observations; never confirmed lifecycle finals.
 */
export function observeTip(
  tip: MifCanonicalCandle | undefined,
  ref: Pick<MifLiquidityReference, "referenceId" | "refSide" | "price">,
): MifLiquidityTipObservation {
  if (!tip) {
    return {
      excursion: "NONE",
      reclaim: "UNKNOWN",
      accepted: false,
      closeState: "UNKNOWN",
      againstReferenceId: ref.referenceId,
      confirmationStatus: "UNKNOWN",
      provisional: false,
    };
  }
  const closeState = closeStateOf(tip);
  const beyondHigh = tip.high > ref.price;
  const beyondLow = tip.low < ref.price;
  const touch = tip.low <= ref.price && tip.high >= ref.price;

  let excursion: MifLiquidityExcursion = "NONE";
  if (ref.refSide === "BUY_SIDE") {
    if (beyondHigh) excursion = "BEYOND_HIGH";
    else if (touch) excursion = "TOUCH";
  } else {
    if (beyondLow) excursion = "BEYOND_LOW";
    else if (touch) excursion = "TOUCH";
  }

  const penetrated =
    (ref.refSide === "BUY_SIDE" && beyondHigh)
    || (ref.refSide === "SELL_SIDE" && beyondLow);

  const reclaimed =
    penetrated
    && (
      ref.refSide === "BUY_SIDE"
        ? tip.close < ref.price
        : tip.close > ref.price
    );
  const accepted =
    penetrated
    && closeState === "CLOSED"
    && (
      ref.refSide === "BUY_SIDE"
        ? tip.close > ref.price
        : tip.close < ref.price
    );

  const provisional = closeState === "FORMING" || closeState === "UNKNOWN";
  return {
    excursion,
    reclaim: reclaimed ? "YES" : penetrated ? "NO" : "UNKNOWN",
    accepted,
    closeState,
    againstReferenceId: ref.referenceId,
    confirmationStatus: provisional ? "PROVISIONAL" : closeState === "CLOSED" ? "CONFIRMED" : "UNKNOWN",
    provisional,
  };
}

function lifecycleFromObs(
  freshnessBars: number,
  tipCandle: MifCanonicalCandle | undefined,
  obs: MifLiquidityTipObservation,
): { lifecycle: MifLiquidityLifecycle; provisionalLifecycle: MifLiquidityLifecycle | null } {
  if (freshnessBars > STALE_BARS) {
    return { lifecycle: "STALE", provisionalLifecycle: null };
  }
  if (!tipCandle) {
    return { lifecycle: "ACTIVE", provisionalLifecycle: null };
  }
  const confirmed =
    obs.closeState === "CLOSED" && obs.confirmationStatus === "CONFIRMED";
  if (obs.accepted && confirmed) {
    return { lifecycle: "ACCEPTED_THROUGH", provisionalLifecycle: null };
  }
  if (obs.excursion !== "NONE" && obs.excursion !== "TOUCH" && obs.reclaim === "YES") {
    if (confirmed) return { lifecycle: "RECLAIMED", provisionalLifecycle: null };
    return { lifecycle: "ACTIVE", provisionalLifecycle: "RECLAIMED" };
  }
  if (obs.excursion !== "NONE" && obs.excursion !== "TOUCH") {
    if (confirmed) return { lifecycle: "SWEPT", provisionalLifecycle: null };
    return { lifecycle: "ACTIVE", provisionalLifecycle: "SWEPT" };
  }
  return { lifecycle: "ACTIVE", provisionalLifecycle: null };
}

function mapConsumedClosed(
  adapted: ReturnType<typeof mifCandlesToStructureCandles>,
  inputCandles: readonly MifCanonicalCandle[],
): { ok: true; candles: MifCanonicalCandle[] } | { ok: false; reason: string } {
  const adaptedClosed = adapted.structureCandles.slice(0, adapted.closedCount);
  const consumed: Array<MifCanonicalCandle | null> = adaptedClosed.map((c) => {
    const srcIndex = c.sourceInputIndex;
    if (typeof srcIndex === "number" && Number.isInteger(srcIndex) && srcIndex >= 0) {
      const src = inputCandles[srcIndex];
      if (!src) return null;
      if (
        src.openTimeSec !== c.time
        || src.open !== c.open
        || src.high !== c.high
        || src.low !== c.low
        || src.close !== c.close
        || String(src.candleState || "").toUpperCase() !== "CLOSED"
      ) {
        return null;
      }
      const expectedKey = c.sourceRevision
        ?? computeObservationRevisionKey({
          time: c.time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          candleState: "CLOSED",
          availableAt: c.availableAt,
          availableAtUtcSec: c.availableAtUtcSec,
          timestampNormalizationStatus: c.timestampNormalizationStatus,
          brokerUtcOffsetSec: c.brokerUtcOffsetSec,
          openTimeUtc: c.openTimeUtc,
          timebase: c.timebase,
        });
      const actualKey = computeObservationRevisionKey({
        time: src.openTimeSec,
        open: src.open,
        high: src.high,
        low: src.low,
        close: src.close,
        candleState: src.candleState,
        availableAt: src.availableAt,
        availableAtUtcSec: (src as { availableAtUtcSec?: number | null }).availableAtUtcSec,
        timestampNormalizationStatus:
          (src as { timestampNormalizationStatus?: string | null }).timestampNormalizationStatus,
        brokerUtcOffsetSec: (src as { brokerUtcOffsetSec?: number | null }).brokerUtcOffsetSec,
        openTimeUtc: (src as { openTimeUtc?: number | null }).openTimeUtc,
        timebase: src.timebase,
      });
      if (!expectedKey || !actualKey || expectedKey !== actualKey) return null;
      return {
        ...src,
        openTimeSec: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        candleState: "CLOSED" as const,
        isClosed: true,
        closed: true,
      } as MifCanonicalCandle;
    }
    const matches = inputCandles.filter(
      (x) =>
        x.openTimeSec === c.time
        && x.open === c.open
        && x.high === c.high
        && x.low === c.low
        && x.close === c.close
        && String(x.candleState || "").toUpperCase() === "CLOSED",
    );
    if (matches.length !== 1) return null;
    return {
      ...matches[0]!,
      openTimeSec: c.time,
      candleState: "CLOSED" as const,
      isClosed: true,
      closed: true,
    } as MifCanonicalCandle;
  });
  if (consumed.some((c) => c == null)) {
    return { ok: false, reason: "EXACT_REVISION_MAPPING_AMBIGUOUS_OR_MISSING_SOURCE_ROW" };
  }
  return { ok: true, candles: consumed as MifCanonicalCandle[] };
}

function selectAnalyticalTip(
  candles: readonly MifCanonicalCandle[],
): { tip: MifCanonicalCandle | undefined; tipIndex: number; formingTip: MifCanonicalCandle | undefined } {
  let lastClosed: MifCanonicalCandle | undefined;
  let lastClosedIdx = -1;
  let lastAny: MifCanonicalCandle | undefined;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    lastAny = c;
    if (String(c.candleState || "").toUpperCase() === "CLOSED") {
      lastClosed = c;
      lastClosedIdx = i;
    }
  }
  const formingTip =
    lastAny && String(lastAny.candleState || "").toUpperCase() === "FORMING"
      ? lastAny
      : undefined;
  return { tip: lastClosed, tipIndex: lastClosedIdx, formingTip };
}

function coverageFromAdapted(
  adapted: ReturnType<typeof mifCandlesToStructureCandles>,
): { complete: boolean; limitations: string[] } {
  const limitations: string[] = [];
  const closed = adapted.structureCandles.slice(0, adapted.closedCount);
  let incomplete = false;
  for (const c of closed) {
    if ((c as { observationGapAfter?: boolean }).observationGapAfter) {
      incomplete = true;
      limitations.push("OBSERVATION_GAP");
    }
    if ((c as { coverageContinuityUnverifiedAfter?: boolean }).coverageContinuityUnverifiedAfter) {
      incomplete = true;
      limitations.push("COVERAGE_CONTINUITY_UNVERIFIED");
    }
  }
  if (adapted.closedCount < 10) {
    incomplete = true;
    limitations.push("INSUFFICIENT_CLOSED_DEPTH");
  }
  return { complete: !incomplete, limitations: [...new Set(limitations)] };
}

function buildReferencesFromGraphSwings(
  swings: readonly MifStructureSwingRef[],
  tipIndex: number,
  tipCandle: MifCanonicalCandle | undefined,
  formingTip: MifCanonicalCandle | undefined,
  timeframe: string,
  coverageComplete: boolean,
): { references: MifLiquidityReference[]; sweepEvents: MifLiquiditySweepEvent[] } {
  const references: MifLiquidityReference[] = [];
  const sweepEvents: MifLiquiditySweepEvent[] = [];

  for (const s of swings) {
    if (s.status !== "CONFIRMED") continue;
    let refType: MifLiquidityReference["refType"] =
      s.kind === "HIGH" ? "SWING_HIGH" : "SWING_LOW";
    if (s.classification === "EQUAL_HIGH") refType = "EQUAL_HIGH";
    if (s.classification === "EQUAL_LOW") refType = "EQUAL_LOW";

    const freshnessBars = tipIndex >= 0 ? Math.max(0, tipIndex - s.candleIndex) : 0;
    const earliestUsable =
      typeof s.evidenceUsableTime === "number" && Number.isFinite(s.evidenceUsableTime)
        ? s.evidenceUsableTime
        : null;
    const availabilityStatus =
      s.availabilityStatus === "KNOWN" && earliestUsable != null ? "KNOWN" : "UNKNOWN";

    const baseRef: MifLiquidityReference = {
      referenceId: s.swingId,
      refType,
      refSide: s.kind === "HIGH" ? "BUY_SIDE" : "SELL_SIDE",
      price: s.price,
      sourceSwingIds: [s.swingId],
      confirmed: true,
      lifecycle: "ACTIVE",
      detectionOpenTimeSec: s.openTimeSec,
      freshnessBars,
      notes: "price-structure reference only; doesNotClaimRestingOrders=true",
      confirmationOpenTimeSec: s.confirmedAtOpenTimeSec ?? null,
      confirmationCloseTimeSec: s.confirmationCloseTime ?? null,
      earliestUsableTimeSec: earliestUsable,
      availabilityStatus,
      lifecycleCoverageComplete: coverageComplete,
      provisionalLifecycle: null,
      sourceRevisionKey: s.sourceRevision ?? null,
    };

    const closedObs = tipCandle ? observeTip(tipCandle, baseRef) : null;
    const formingObs = formingTip ? observeTip(formingTip, baseRef) : null;

    const isBeyond = (obs: MifLiquidityTipObservation | null) =>
      !!obs && obs.excursion !== "NONE" && obs.excursion !== "TOUCH";
    const closedBeyond = isBeyond(closedObs);
    const formingBeyond = isBeyond(formingObs);

    let lifecycle: MifLiquidityLifecycle = freshnessBars > STALE_BARS ? "STALE" : "ACTIVE";
    let provisionalLifecycle: MifLiquidityLifecycle | null = null;

    if (closedObs && lifecycle === "ACTIVE") {
      const life = lifecycleFromObs(freshnessBars, tipCandle, closedObs);
      lifecycle = life.lifecycle;
      provisionalLifecycle = life.provisionalLifecycle;
    }
    // FORMING never finalizes confirmed lifecycle (P04-F011).
    // A closed NONE/TOUCH must not hide a provisional forming reclaim,
    // and it must not be published as confirmed RECLAIMED.
    if (!closedBeyond && formingObs && lifecycle === "ACTIVE") {
      const life = lifecycleFromObs(freshnessBars, formingTip, formingObs);
      provisionalLifecycle = life.provisionalLifecycle ?? (
        formingObs.reclaim === "YES"
          ? "RECLAIMED"
          : formingObs.excursion !== "NONE" && formingObs.excursion !== "TOUCH"
            ? "SWEPT"
            : null
      );
      lifecycle = "ACTIVE";
    }

    if (!coverageComplete && lifecycle === "ACTIVE" && !closedObs?.accepted) {
      // Do not manufacture untouched proof under incomplete coverage.
      // Keep ACTIVE descriptive but mark coverage incomplete on the ref.
    }

    const ref: MifLiquidityReference = {
      ...baseRef,
      lifecycle: coverageComplete || lifecycle !== "ACTIVE" ? lifecycle : lifecycle,
      provisionalLifecycle,
      lifecycleCoverageComplete: coverageComplete,
    };
    references.push(ref);

    const obsForEvent = closedBeyond ? closedObs : formingBeyond ? formingObs : (closedObs ?? formingObs);
    const eventCandle = closedBeyond
      ? tipCandle
      : formingBeyond
        ? formingTip
        : closedObs
          ? tipCandle
          : formingTip;
    if (
      obsForEvent
      && eventCandle
      && obsForEvent.excursion !== "NONE"
      && obsForEvent.excursion !== "TOUCH"
    ) {
      const closeResolved = resolveComparableClose(eventCandle, timeframe);
      const obsAvail = parseRevisionAvailableAtSec(eventCandle);
      const obsClose =
        closeResolved.kind === "AUTHORITATIVE_CLOSE"
          ? closeResolved.closeSec
          : eventCandle.closeTimeSec;
      const eventUsableParts = [
        earliestUsable,
        typeof obsClose === "number" ? obsClose : null,
        obsAvail,
      ].filter((n): n is number => typeof n === "number" && Number.isFinite(n));
      const eventUsableTimeSec = eventUsableParts.length ? Math.max(...eventUsableParts) : null;

      const temporalOk =
        earliestUsable != null
        && availabilityStatus === "KNOWN"
        && typeof eventCandle.openTimeSec === "number"
        && earliestUsable <= eventCandle.openTimeSec;

      const provisional = obsForEvent.provisional === true || obsForEvent.closeState !== "CLOSED";
      const withholding: string[] = [];
      if (!temporalOk) withholding.push("TEMPORAL_ORDER_UNPROVEN");
      if (availabilityStatus !== "KNOWN") withholding.push("REFERENCE_AVAILABILITY_UNKNOWN");
      if (earliestUsable == null) withholding.push("REFERENCE_USABLE_TIME_UNKNOWN");
      if (provisional) withholding.push("PROVISIONAL_OBSERVATION");
      if (!coverageComplete) withholding.push("INCOMPLETE_HISTORICAL_COVERAGE");
      if (obsForEvent.accepted && obsForEvent.reclaim === "YES") {
        withholding.push("CONTRADICTORY_ACCEPTED_AND_RECLAIM");
      }

      const analyticalEligible =
        !provisional
        && temporalOk
        && availabilityStatus === "KNOWN"
        && obsForEvent.closeState === "CLOSED"
        && !(obsForEvent.accepted && obsForEvent.reclaim === "YES")
        && (obsForEvent.reclaim === "YES" || obsForEvent.accepted);

      const revKey = computeObservationRevisionKey({
        time: eventCandle.openTimeSec,
        open: eventCandle.open,
        high: eventCandle.high,
        low: eventCandle.low,
        close: eventCandle.close,
        candleState: eventCandle.candleState,
        availableAt: eventCandle.availableAt,
        availableAtUtcSec: (eventCandle as { availableAtUtcSec?: number | null }).availableAtUtcSec,
        timestampNormalizationStatus:
          (eventCandle as { timestampNormalizationStatus?: string | null }).timestampNormalizationStatus,
        brokerUtcOffsetSec: (eventCandle as { brokerUtcOffsetSec?: number | null }).brokerUtcOffsetSec,
        openTimeUtc: (eventCandle as { openTimeUtc?: number | null }).openTimeUtc,
        timebase: eventCandle.timebase,
      });

      const eventId = idHash({
        kind: "liq-sweep-event",
        referenceId: ref.referenceId,
        open: eventCandle.openTimeSec,
        rev: revKey,
        excursion: obsForEvent.excursion,
        reclaim: obsForEvent.reclaim,
        accepted: obsForEvent.accepted,
        closeState: obsForEvent.closeState,
      }).slice(0, 32);

      sweepEvents.push({
        eventId: `lse:${eventId}`,
        referenceId: ref.referenceId,
        refSide: ref.refSide,
        refType: ref.refType,
        price: ref.price,
        observationOpenTimeSec: eventCandle.openTimeSec,
        observationCloseTimeSec: typeof obsClose === "number" ? obsClose : null,
        observationRevisionKey: revKey,
        excursion: obsForEvent.excursion,
        reclaim: obsForEvent.reclaim,
        accepted: obsForEvent.accepted,
        closeState: obsForEvent.closeState,
        confirmationStatus: provisional ? "PROVISIONAL" : "CONFIRMED",
        provisional,
        referenceUsableTimeSec: earliestUsable,
        referenceAvailabilityStatus: availabilityStatus,
        eventUsableTimeSec,
        temporalOrder: temporalOk ? "BEFORE_SWEEP" : earliestUsable == null ? "UNKNOWN" : "INVALID",
        analyticalEligible,
        withholdingReasons: withholding,
      });
    }
  }

  return { references, sweepEvents };
}

export function assessMifLiquidityReference(
  input: AssessMifLiquidityReferenceInput,
): MifLiquidityReferenceAssessment {
  const providerSymbol = String(input.providerSymbol || "").trim().toUpperCase();
  const timeframe = String(input.timeframe || "").trim().toUpperCase();
  const assessmentTimestamp = input.assessmentTimestamp ?? new Date().toISOString();
  const params = mergeStructureParams(input.structureParams ?? DEFAULT_STRUCTURE_PARAMS);
  const instrument = input.instrument ?? null;
  const asOfMs = Date.parse(assessmentTimestamp);
  const consumerAsOfSec = Number.isFinite(asOfMs) ? Math.floor(asOfMs / 1000) : null;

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
      sweepEvents: [],
      eligibleSweepEvents: [],
      consumerAsOfSec,
      historicalCoverageComplete: null,
      coverageLimitations: [],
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

  const { tip: tipCandle, tipIndex, formingTip } = selectAnalyticalTip(input.candles);
  const coverage = coverageFromAdapted(adapted);

  const suppliedGraph = input.marketStructure?.canonicalSwingGraph ?? null;
  const requireGraph = input.requireCanonicalGraph === true;
  let derivationMode: MifStructureDerivationMode;
  let canonicalGraphRef: MifCanonicalGraphRef | null = null;
  let references: MifLiquidityReference[];
  let sweepEvents: MifLiquiditySweepEvent[];

  if (suppliedGraph || requireGraph) {
    const mapped = mapConsumedClosed(adapted, input.candles);
    if (!mapped.ok) {
      return empty("BLOCKED", mapped.reason);
    }
    const requireAsOf = input.requireAsOfApplicability ?? requireGraph;
    if (requireAsOf && (consumerAsOfSec == null || !Number.isFinite(consumerAsOfSec))) {
      return empty("BLOCKED", "REQUIRED_ASOF_CUTOFF_INVALID");
    }
    const validated = validateCanonicalSwingGraphForConsumer({
      graph: suppliedGraph,
      providerSymbol,
      timeframe,
      closedCount: adapted.closedCount,
      candles: mapped.candles,
      structureParams: params,
      qualityInputIdentity: gate.qualityInputIdentity,
      requireQualityEligible: true,
      requireTrustedSemantic: true,
      consumerAsOfSec,
      requireAsOfApplicability: requireAsOf,
    });
    if (!validated.ok) {
      return empty("BLOCKED", validated.reason);
    }
    const built = buildReferencesFromGraphSwings(
      validated.graph.swings,
      tipIndex,
      tipCandle,
      formingTip,
      timeframe,
      coverage.complete,
    );
    references = built.references;
    sweepEvents = built.sweepEvents;
    derivationMode = "CANONICAL_GRAPH";
    canonicalGraphRef = {
      graphIdentity: validated.graph.graphIdentity,
      assessmentId: input.marketStructure?.assessmentId ?? "",
    };
  } else {
    const swings = detectSwings(
      adapted.structureCandles,
      adapted.closedCount,
      params,
      false,
    );
    const classifications = classifyConfirmedSwings(swings, params);
    const classById = new Map(classifications.map((c) => [c.swingId, c]));
    const fakeSwings: MifStructureSwingRef[] = [];
    for (const s of swings) {
      if (s.status !== "CONFIRMED") continue;
      const cls = classById.get(s.id);
      fakeSwings.push({
        swingId: s.id,
        kind: s.kind,
        status: "CONFIRMED",
        price: s.price,
        openTimeSec: s.time,
        candleIndex: s.index,
        confirmedAtIndex: s.confirmedAtIndex ?? null,
        confirmedAtOpenTimeSec: s.confirmedAtTime ?? null,
        classification:
          cls?.label === "EQUAL_HIGH" || cls?.label === "EQUAL_LOW"
            || cls?.label === "HH" || cls?.label === "HL"
            || cls?.label === "LH" || cls?.label === "LL"
            ? cls.label
            : null,
        priorSwingId: null,
        availabilityStatus: "UNKNOWN",
        evidenceUsableTime: null,
        confirmationCloseTime: null,
      } as MifStructureSwingRef);
    }
    const built = buildReferencesFromGraphSwings(
      fakeSwings,
      tipIndex,
      tipCandle,
      formingTip,
      timeframe,
      coverage.complete,
    );
    references = built.references;
    sweepEvents = built.sweepEvents;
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

  const ranked = [...references].sort((a, b) => {
    const rank = (l: MifLiquidityLifecycle) =>
      l === "ACTIVE" || l === "SWEPT" || l === "RECLAIMED" ? 0
        : l === "STALE" ? 2
          : 1;
    const d = rank(a.lifecycle) - rank(b.lifecycle);
    if (d !== 0) return d;
    return b.detectionOpenTimeSec - a.detectionOpenTimeSec;
  });
  const primaryReference = ranked[0]!;
  const tipObservation = observeTip(tipCandle ?? formingTip, primaryReference);

  const eligibleSweepEvents = sweepEvents.filter((e) => e.analyticalEligible);

  let status: MifLiquidityReferenceStatus = "VALID";
  if (gate.qualityStatus === "WARNING") status = "WARNING";
  if (gate.qualityStatus === "DEGRADED") status = "DEGRADED";
  if (primaryReference.lifecycle === "STALE") status = "WARNING";
  if (!coverage.complete) status = status === "VALID" ? "WARNING" : status;

  const id = idHash({
    contractId: MIF_LIQUIDITY_REFERENCE_CONTRACT_ID,
    contractVersion: MIF_LIQUIDITY_REFERENCE_CONTRACT_VERSION,
    providerSymbol,
    timeframe,
    refs: references.map((r) => ({
      id: r.referenceId,
      life: r.lifecycle,
      usable: r.earliestUsableTimeSec ?? null,
    })),
    events: sweepEvents.map((e) => e.eventId),
    tip: tipObservation
      ? {
          excursion: tipObservation.excursion,
          reclaim: tipObservation.reclaim,
          accepted: tipObservation.accepted,
          closeState: tipObservation.closeState,
          against: tipObservation.againstReferenceId,
        }
      : null,
    structureRef: input.marketStructure?.assessmentId ?? null,
    derivationMode,
    graphIdentity: canonicalGraphRef?.graphIdentity ?? null,
    asOf: consumerAsOfSec,
    coverage: coverage.complete,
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
    sweepEvents,
    eligibleSweepEvents,
    consumerAsOfSec,
    historicalCoverageComplete: coverage.complete,
    coverageLimitations: coverage.limitations,
    derivationMode,
    canonicalGraphRef,
    qualityRef,
    diagnosticsSummary:
      `refs=${references.length}; primary=${primaryReference.referenceId}; lifecycle=${primaryReference.lifecycle}; events=${sweepEvents.length}; eligible=${eligibleSweepEvents.length}; derivation=${derivationMode}`,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalLiquidityInformationOnly: true,
    doesNotClaimRestingOrders: true,
  };
}
