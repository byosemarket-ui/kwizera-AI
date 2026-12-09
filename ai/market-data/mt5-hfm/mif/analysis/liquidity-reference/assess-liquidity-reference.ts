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

function isBeyondObs(obs: MifLiquidityTipObservation | null | undefined): boolean {
  return !!obs && obs.excursion !== "NONE" && obs.excursion !== "TOUCH";
}

/** Causal blockers that prevent confirmed historical interaction (≠ current B7 eligibility). */
const CAUSAL_CONFIRMATION_BLOCKERS = new Set([
  "PROVISIONAL_OBSERVATION",
  "REFERENCE_AVAILABILITY_UNKNOWN",
  "REFERENCE_USABLE_TIME_UNKNOWN",
  "COMPARABLE_OBSERVATION_CLOSURE_UNAVAILABLE",
  "COMPARABLE_OBSERVATION_OPEN_UNAVAILABLE",
  "OBSERVATION_REVISION_AVAILABILITY_UNKNOWN",
  "TEMPORAL_ORDER_UNPROVEN",
  "EVENT_USABLE_TIME_INCOMPLETE",
  "EVENT_USABLE_AFTER_CONSUMER_ASOF",
  "REFERENCE_FORMED_WITHIN_SWEEP_INTERVAL",
  "CONTRADICTORY_ACCEPTED_AND_RECLAIM",
]);

function pushSweepEvent(input: {
  ref: MifLiquidityReference;
  obs: MifLiquidityTipObservation;
  eventCandle: MifCanonicalCandle;
  timeframe: string;
  providerSymbol: string;
  instrumentKey: string | null;
  coverageComplete: boolean;
  consumerAsOfSec: number | null;
  /** Bars from supporting swing to tip. */
  referenceFreshnessBars: number;
  /** Bars from interaction observation to tip. */
  eventFreshnessBars: number;
  events: MifLiquiditySweepEvent[];
}): MifLiquiditySweepEvent | null {
  const {
    ref,
    obs,
    eventCandle,
    timeframe,
    providerSymbol,
    instrumentKey,
    coverageComplete,
    consumerAsOfSec,
    referenceFreshnessBars,
    eventFreshnessBars,
    events,
  } = input;
  if (!isBeyondObs(obs)) return null;

  const closeResolved = resolveComparableClose(eventCandle, timeframe);
  const obsAvail = parseRevisionAvailableAtSec(eventCandle);
  const comparableOpen = closeResolved.comparableOpenUtcSec;
  const comparableClose =
    closeResolved.kind === "AUTHORITATIVE_CLOSE" ? closeResolved.closeSec : null;
  const earliestUsable = ref.earliestUsableTimeSec ?? null;
  const availabilityStatus = ref.availabilityStatus === "KNOWN" ? "KNOWN" : "UNKNOWN";
  const observationAvailabilityStatus =
    obsAvail != null && eventCandle.availabilityStatus === "KNOWN" ? "KNOWN" : "UNKNOWN";

  const withholding: string[] = [];
  const provisional = obs.provisional === true || obs.closeState !== "CLOSED";
  if (provisional) withholding.push("PROVISIONAL_OBSERVATION");
  if (availabilityStatus !== "KNOWN") withholding.push("REFERENCE_AVAILABILITY_UNKNOWN");
  if (earliestUsable == null) withholding.push("REFERENCE_USABLE_TIME_UNKNOWN");
  if (!coverageComplete) withholding.push("INCOMPLETE_HISTORICAL_COVERAGE");
  if (closeResolved.kind !== "AUTHORITATIVE_CLOSE" || comparableClose == null) {
    withholding.push("COMPARABLE_OBSERVATION_CLOSURE_UNAVAILABLE");
  }
  if (comparableOpen == null) withholding.push("COMPARABLE_OBSERVATION_OPEN_UNAVAILABLE");
  if (obsAvail == null || observationAvailabilityStatus !== "KNOWN") {
    withholding.push("OBSERVATION_REVISION_AVAILABILITY_UNKNOWN");
  }
  if (referenceFreshnessBars > STALE_BARS) withholding.push("REFERENCE_STALE");
  if (eventFreshnessBars > STALE_BARS) withholding.push("EVENT_STALE");
  if (obs.accepted && obs.reclaim === "YES") {
    withholding.push("CONTRADICTORY_ACCEPTED_AND_RECLAIM");
  }

  const temporalOk =
    earliestUsable != null
    && availabilityStatus === "KNOWN"
    && comparableOpen != null
    && earliestUsable <= comparableOpen;
  if (!temporalOk) withholding.push("TEMPORAL_ORDER_UNPROVEN");
  // Reference usable mid-bar of the sweep candle is not a causal pre-interval wick proof.
  if (
    earliestUsable != null
    && comparableOpen != null
    && comparableClose != null
    && earliestUsable > comparableOpen
    && earliestUsable <= comparableClose
  ) {
    withholding.push("REFERENCE_FORMED_WITHIN_SWEEP_INTERVAL");
  }

  // All mandatory deps required — never invent KNOWN usable time from a partial set.
  const eventUsableTimeSec =
    earliestUsable != null
    && comparableClose != null
    && obsAvail != null
      ? Math.max(earliestUsable, comparableClose, obsAvail)
      : null;
  if (eventUsableTimeSec == null) withholding.push("EVENT_USABLE_TIME_INCOMPLETE");
  if (
    eventUsableTimeSec != null
    && consumerAsOfSec != null
    && eventUsableTimeSec > consumerAsOfSec
  ) {
    withholding.push("EVENT_USABLE_AFTER_CONSUMER_ASOF");
  }

  const uniqueWithholding = [...new Set(withholding)];
  const causallyConfirmed =
    !provisional
    && obs.closeState === "CLOSED"
    && !uniqueWithholding.some((w) => CAUSAL_CONFIRMATION_BLOCKERS.has(w));

  // Current B7 reclaim qualification — distinct from historical causal confirmation.
  const analyticalEligible =
    causallyConfirmed
    && uniqueWithholding.length === 0
    && obs.reclaim === "YES"
    && !obs.accepted
    && referenceFreshnessBars <= STALE_BARS
    && eventFreshnessBars <= STALE_BARS
    && coverageComplete
    && eventUsableTimeSec != null
    && (consumerAsOfSec == null || eventUsableTimeSec <= consumerAsOfSec);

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
  const referenceRevisionKey = ref.sourceRevisionKey ?? null;

  const eventId = idHash({
    kind: "liq-sweep-event",
    provider: providerSymbol,
    instrument: instrumentKey,
    timeframe,
    referenceId: ref.referenceId,
    referenceRevision: referenceRevisionKey,
    open: eventCandle.openTimeSec,
    rev: revKey,
    excursion: obs.excursion,
    reclaim: obs.reclaim,
    accepted: obs.accepted,
    closeState: obs.closeState,
  }).slice(0, 32);

  const event: MifLiquiditySweepEvent = {
    eventId: `lse:${eventId}`,
    referenceId: ref.referenceId,
    referenceRevisionKey,
    refSide: ref.refSide,
    refType: ref.refType,
    price: ref.price,
    observationOpenTimeSec: eventCandle.openTimeSec,
    observationCloseTimeSec: comparableClose,
    observationRevisionKey: revKey,
    observationAvailabilityStatus,
    excursion: obs.excursion,
    reclaim: obs.reclaim,
    accepted: obs.accepted,
    closeState: obs.closeState,
    confirmationStatus: provisional ? "PROVISIONAL" : causallyConfirmed ? "CONFIRMED" : "PROVISIONAL",
    provisional: provisional || !causallyConfirmed,
    referenceUsableTimeSec: earliestUsable,
    referenceAvailabilityStatus: availabilityStatus,
    referenceFreshnessBars,
    eventFreshnessBars,
    eventUsableTimeSec,
    temporalOrder: temporalOk ? "BEFORE_SWEEP" : earliestUsable == null ? "UNKNOWN" : "INVALID",
    causallyConfirmed,
    analyticalEligible,
    withholdingReasons: uniqueWithholding,
  };
  events.push(event);
  return event;
}

/**
 * Bounded causal scan of exact admitted closed observations after each reference
 * becomes usable. Tip-only interaction is insufficient for historical lifecycle.
 */
function buildReferencesFromGraphSwings(
  swings: readonly MifStructureSwingRef[],
  closedCandles: readonly MifCanonicalCandle[],
  tipIndex: number,
  tipCandle: MifCanonicalCandle | undefined,
  formingTip: MifCanonicalCandle | undefined,
  timeframe: string,
  providerSymbol: string,
  instrumentKey: string | null,
  coverageComplete: boolean,
  consumerAsOfSec: number | null,
): { references: MifLiquidityReference[]; sweepEvents: MifLiquiditySweepEvent[] } {
  const references: MifLiquidityReference[] = [];
  const sweepEvents: MifLiquiditySweepEvent[] = [];

  for (const s of swings) {
    if (s.status !== "CONFIRMED") continue;
    let refType: MifLiquidityReference["refType"] =
      s.kind === "HIGH" ? "SWING_HIGH" : "SWING_LOW";
    if (s.classification === "EQUAL_HIGH") refType = "EQUAL_HIGH";
    if (s.classification === "EQUAL_LOW") refType = "EQUAL_LOW";

    const referenceFreshnessBars = tipIndex >= 0 ? Math.max(0, tipIndex - s.candleIndex) : 0;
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
      freshnessBars: referenceFreshnessBars,
      notes: "price-structure reference only; doesNotClaimRestingOrders=true",
      confirmationOpenTimeSec: s.confirmedAtOpenTimeSec ?? null,
      confirmationCloseTimeSec: s.confirmationCloseTime ?? null,
      earliestUsableTimeSec: earliestUsable,
      availabilityStatus,
      lifecycleCoverageComplete: coverageComplete,
      provisionalLifecycle: null,
      sourceRevisionKey: s.sourceRevision ?? null,
    };

    const scanStart = Math.max(0, (s.candleIndex ?? -1) + 1);
    let latestConfirmedLifecycle: MifLiquidityLifecycle | null = null;
    let latestConfirmedOpen = -1;
    const refEvents: MifLiquiditySweepEvent[] = [];

    for (let i = scanStart; i < closedCandles.length; i++) {
      const bar = closedCandles[i]!;
      const openResolved = resolveComparableClose(bar, timeframe);
      const openUtc = openResolved.comparableOpenUtcSec;
      const closeUtc =
        openResolved.kind === "AUTHORITATIVE_CLOSE" ? openResolved.closeSec : null;
      // Skip only when the bar ends before the reference is usable.
      // Mid-bar usable time is evaluated below so formation-spanning cannot silently
      // invent a causal wick sweep — it is withheld with an explicit reason.
      if (earliestUsable != null && closeUtc != null && earliestUsable > closeUtc) {
        continue;
      }
      if (earliestUsable != null && openUtc == null) {
        // Unknown comparable open cannot establish causal interaction timing.
        continue;
      }
      const obs = observeTip(bar, baseRef);
      if (!isBeyondObs(obs)) continue;
      const eventFreshnessBars = tipIndex >= 0 ? Math.max(0, tipIndex - i) : referenceFreshnessBars;
      const event = pushSweepEvent({
        ref: baseRef,
        obs,
        eventCandle: bar,
        timeframe,
        providerSymbol,
        instrumentKey,
        coverageComplete,
        consumerAsOfSec,
        referenceFreshnessBars,
        eventFreshnessBars,
        events: sweepEvents,
      });
      if (!event) continue;
      refEvents.push(event);
      // Only causally confirmed interactions update confirmed historical lifecycle.
      // Accepted-through may update lifecycle; withheld observations must not.
      if (event.causallyConfirmed) {
        const life = lifecycleFromObs(0, bar, obs);
        if (life.lifecycle !== "ACTIVE" && bar.openTimeSec >= latestConfirmedOpen) {
          latestConfirmedLifecycle = life.lifecycle;
          latestConfirmedOpen = bar.openTimeSec;
        }
      }
    }

    const closedObs = tipCandle ? observeTip(tipCandle, baseRef) : null;
    const formingObs = formingTip ? observeTip(formingTip, baseRef) : null;

    let lifecycle: MifLiquidityLifecycle = referenceFreshnessBars > STALE_BARS ? "STALE" : "ACTIVE";
    let provisionalLifecycle: MifLiquidityLifecycle | null = null;

    // Historical causally confirmed interaction survives a later quiet tip (P04-F001).
    // Do not invent confirmed lifecycle from tip geometry lacking causal proof.
    if (latestConfirmedLifecycle && lifecycle !== "STALE") {
      lifecycle = latestConfirmedLifecycle;
    }

    // FORMING never finalizes confirmed lifecycle (P04-F011).
    if (!isBeyondObs(closedObs) && formingObs && (lifecycle === "ACTIVE" || latestConfirmedLifecycle)) {
      provisionalLifecycle =
        formingObs.reclaim === "YES"
          ? "RECLAIMED"
          : isBeyondObs(formingObs)
            ? "SWEPT"
            : null;
      if (!latestConfirmedLifecycle) lifecycle = "ACTIVE";
    } else if (closedObs && isBeyondObs(closedObs) && !latestConfirmedLifecycle && lifecycle === "ACTIVE") {
      // Tip beyond without causal confirmation remains display/provisional only.
      provisionalLifecycle =
        closedObs.reclaim === "YES"
          ? "RECLAIMED"
          : closedObs.accepted
            ? "ACCEPTED_THROUGH"
            : "SWEPT";
    }

    // Tip forming beyond still emits provisional event (not confirmed).
    if (formingObs && isBeyondObs(formingObs) && formingTip) {
      pushSweepEvent({
        ref: baseRef,
        obs: formingObs,
        eventCandle: formingTip,
        timeframe,
        providerSymbol,
        instrumentKey,
        coverageComplete,
        consumerAsOfSec,
        referenceFreshnessBars,
        eventFreshnessBars: 0,
        events: sweepEvents,
      });
    }

    void refEvents;
    references.push({
      ...baseRef,
      lifecycle,
      provisionalLifecycle,
      lifecycleCoverageComplete: coverageComplete,
    });
  }

  return { references, sweepEvents };
}

/**
 * Later causally confirmed accepted-through on the same reference invalidates
 * earlier reclaim events for *current* eligibility while preserving history.
 */
export function applyCurrentEligibilityInvalidation(
  events: readonly MifLiquiditySweepEvent[],
): MifLiquiditySweepEvent[] {
  const latestAcceptedThroughOpen = new Map<string, number>();
  for (const e of events) {
    if (!e.causallyConfirmed || !e.accepted || e.reclaim === "YES") continue;
    const prev = latestAcceptedThroughOpen.get(e.referenceId) ?? -Infinity;
    if (e.observationOpenTimeSec >= prev) {
      latestAcceptedThroughOpen.set(e.referenceId, e.observationOpenTimeSec);
    }
  }
  return events.map((e) => {
    const laterAccepted = latestAcceptedThroughOpen.get(e.referenceId);
    if (
      laterAccepted == null
      || !e.analyticalEligible
      || e.observationOpenTimeSec >= laterAccepted
    ) {
      return e;
    }
    return {
      ...e,
      analyticalEligible: false,
      withholdingReasons: [
        ...new Set([...e.withholdingReasons, "CURRENT_INVALIDATED_BY_LATER_ACCEPTED_THROUGH"]),
      ],
    };
  });
}

/**
 * Opposing BUY_SIDE and SELL_SIDE events on the same observation may both be
 * causally confirmed historically. Hash/eventId order is not directional evidence.
 * Clear *current* eligibility with an explicit ambiguity reason; preserve history.
 */
export function applyOpposingSameObservationAmbiguity(
  events: readonly MifLiquiditySweepEvent[],
): MifLiquiditySweepEvent[] {
  const eligibleByOpen = new Map<number, MifLiquiditySweepEvent[]>();
  for (const e of events) {
    if (!e.analyticalEligible) continue;
    const list = eligibleByOpen.get(e.observationOpenTimeSec) ?? [];
    list.push(e);
    eligibleByOpen.set(e.observationOpenTimeSec, list);
  }
  const ambiguousOpens = new Set<number>();
  for (const [open, group] of eligibleByOpen) {
    const sides = new Set(group.map((e) => e.refSide));
    if (sides.has("BUY_SIDE") && sides.has("SELL_SIDE")) {
      ambiguousOpens.add(open);
    }
  }
  if (!ambiguousOpens.size) return [...events];
  return events.map((e) => {
    if (!e.analyticalEligible || !ambiguousOpens.has(e.observationOpenTimeSec)) {
      return e;
    }
    return {
      ...e,
      analyticalEligible: false,
      withholdingReasons: [
        ...new Set([
          ...e.withholdingReasons,
          "CURRENT_DIRECTION_AMBIGUOUS_OPPOSING_SAME_OBSERVATION",
        ]),
      ],
    };
  });
}

/**
 * Prefer current eligible reclaim events.
 * Returns null when no unambiguous current directional selection exists —
 * including opposing same-observation eligibility (after ambiguity apply).
 * Does not invent directional superiority from eventId ordering.
 */
export function selectPrimaryEligibleSweepEvent(
  events: readonly MifLiquiditySweepEvent[],
): MifLiquiditySweepEvent | null {
  const eligible = events.filter((e) => e.analyticalEligible);
  if (!eligible.length) return null;

  // Defense in depth: refuse current selection if opposing sides remain eligible
  // on the same observation (caller should have applied ambiguity clearing).
  const byOpen = new Map<number, Set<string>>();
  for (const e of eligible) {
    const sides = byOpen.get(e.observationOpenTimeSec) ?? new Set<string>();
    sides.add(e.refSide);
    byOpen.set(e.observationOpenTimeSec, sides);
  }
  for (const sides of byOpen.values()) {
    if (sides.has("BUY_SIDE") && sides.has("SELL_SIDE")) {
      return null;
    }
  }

  return [...eligible].sort((a, b) => {
    const ar = a.reclaim === "YES" ? 0 : 1;
    const br = b.reclaim === "YES" ? 0 : 1;
    if (ar !== br) return ar - br;
    if (b.observationOpenTimeSec !== a.observationOpenTimeSec) {
      return b.observationOpenTimeSec - a.observationOpenTimeSec;
    }
    // Same-side / correlated: stable identity break only — not directional ranking.
    return a.eventId.localeCompare(b.eventId);
  })[0] ?? null;
}

function consumedSeriesIdentityFromCandles(
  candles: readonly MifCanonicalCandle[],
): string {
  return idHash({
    kind: "consumed-closed-series",
    n: candles.length,
    rows: candles.map((c) =>
      computeObservationRevisionKey({
        time: c.openTimeSec,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        candleState: c.candleState,
        availableAt: c.availableAt,
        availableAtUtcSec: (c as { availableAtUtcSec?: number | null }).availableAtUtcSec,
        timestampNormalizationStatus:
          (c as { timestampNormalizationStatus?: string | null }).timestampNormalizationStatus,
        brokerUtcOffsetSec: (c as { brokerUtcOffsetSec?: number | null }).brokerUtcOffsetSec,
        openTimeUtc: (c as { openTimeUtc?: number | null }).openTimeUtc,
        timebase: c.timebase,
      })
    ),
  });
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

  const instrumentKey =
    instrument && typeof (instrument as { symbol?: string }).symbol === "string"
      ? String((instrument as { symbol?: string }).symbol)
      : null;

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
      consumedSeriesIdentity: null,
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

  const coverage = coverageFromAdapted(adapted);
  // Provisional FORMING tip remains from original inputs; confirmed tip from admitted closed rows.
  const { formingTip } = selectAnalyticalTip(input.candles);

  const suppliedGraph = input.marketStructure?.canonicalSwingGraph ?? null;
  const requireGraph = input.requireCanonicalGraph === true;
  let derivationMode: MifStructureDerivationMode;
  let canonicalGraphRef: MifCanonicalGraphRef | null = null;
  let references: MifLiquidityReference[];
  let sweepEvents: MifLiquiditySweepEvent[];
  let tipCandle: MifCanonicalCandle | undefined;
  let tipIndex = -1;
  let consumedSeriesIdentity: string | null = null;

  if (suppliedGraph || requireGraph) {
    const mapped = mapConsumedClosed(adapted, input.candles);
    if (!mapped.ok) {
      return empty("BLOCKED", mapped.reason);
    }
    consumedSeriesIdentity = consumedSeriesIdentityFromCandles(mapped.candles);
    const tipSel = selectAnalyticalTip(mapped.candles);
    tipCandle = tipSel.tip;
    tipIndex = tipSel.tipIndex;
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
      mapped.candles,
      tipIndex,
      tipCandle,
      formingTip,
      timeframe,
      providerSymbol,
      instrumentKey,
      coverage.complete,
      consumerAsOfSec,
    );
    references = built.references;
    sweepEvents = built.sweepEvents;
    derivationMode = "CANONICAL_GRAPH";
    canonicalGraphRef = {
      graphIdentity: validated.graph.graphIdentity,
      assessmentId: input.marketStructure?.assessmentId ?? "",
    };
  } else {
    const mapped = mapConsumedClosed(adapted, input.candles);
    const closedForScan = mapped.ok
      ? mapped.candles
      : adapted.structureCandles.slice(0, adapted.closedCount).map((c) => ({
          ...input.candles.find((x) => x.openTimeSec === c.time)!,
          openTimeSec: c.time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          candleState: "CLOSED" as const,
        })).filter((c) => c && Number.isFinite(c.openTimeSec)) as MifCanonicalCandle[];
    if (mapped.ok) consumedSeriesIdentity = consumedSeriesIdentityFromCandles(mapped.candles);
    else if (closedForScan.length) {
      consumedSeriesIdentity = consumedSeriesIdentityFromCandles(closedForScan);
    }
    const tipSel = selectAnalyticalTip(closedForScan);
    tipCandle = tipSel.tip;
    tipIndex = tipSel.tipIndex;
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
      closedForScan,
      tipIndex,
      tipCandle,
      formingTip,
      timeframe,
      providerSymbol,
      instrumentKey,
      coverage.complete,
      consumerAsOfSec,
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

  // Reassess current eligibility after later accepted-through on the same reference.
  sweepEvents = applyCurrentEligibilityInvalidation(sweepEvents);
  // Opposing same-observation BUY/SELL eligibility is not directional evidence.
  sweepEvents = applyOpposingSameObservationAmbiguity(sweepEvents);

  // Unambiguous eligible selection only; history remains in sweepEvents.
  const eligibleSweepEvents = (() => {
    const primary = selectPrimaryEligibleSweepEvent(sweepEvents);
    if (!primary) return [] as MifLiquiditySweepEvent[];
    return sweepEvents
      .filter((e) => e.analyticalEligible)
      .sort((a, b) => {
        const ar = a.reclaim === "YES" ? 0 : 1;
        const br = b.reclaim === "YES" ? 0 : 1;
        if (ar !== br) return ar - br;
        if (b.observationOpenTimeSec !== a.observationOpenTimeSec) {
          return b.observationOpenTimeSec - a.observationOpenTimeSec;
        }
        return a.eventId.localeCompare(b.eventId);
      });
  })();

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
    consumedSeriesIdentity,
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
