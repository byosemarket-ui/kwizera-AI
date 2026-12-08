/**
 * Phase 5D.6 — assessMifMarketStructure (HFM_MT5).
 * P2 MS-001: causal BOS/CHoCH via detectStructureEventsCausal.
 * Reuses forex-structure swings/classify. No look-ahead. No fabrication.
 * Legacy detectStructureEvents / detectMarketStructure are NOT used here.
 *
 * Step 10 / MS-006: HFM MIF path is intentionally separate from Charts
 * `detectMarketStructure` windowing (trailing scanBars + optional forming).
 * Compare products only under equalized inputs/params/window (parity tests).
 *
 * Step 10 / MS-007: Published MS events are an occurrence ledger (retention
 * capped); they are not a supersession lifecycle over structure levels.
 */
import { createHash } from "node:crypto";
import {
  classifyConfirmedSwings,
  resolveTrendState,
} from "../../../../../forex-structure/classify.js";
import {
  CAUSAL_STRUCTURE_RULE_ID,
  detectStructureEventsCausal,
} from "../../../../../forex-structure/events-causal.js";
import { DEFAULT_STRUCTURE_PARAMS, mergeStructureParams } from "../../../../../forex-structure/params.js";
import { detectSwings } from "../../../../../forex-structure/swings.js";
import type { StructureRuleParams } from "../../../../../forex-structure/types.js";
import {
  deriveCloseTimeSec,
  resolveTimeframeDurationSec,
  type MifCanonicalCandle,
} from "../../canonical/candle.js";
import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import { computeObservationRevisionKey } from "../observation-identity.js";
import type { MifStep1DataIntegrityAssessment } from "../../quality/types.js";
import { stableSerialize } from "../../quality/stable-identity.js";
import { mifCandlesToStructureCandles } from "../adapter/mif-to-structure-candle.js";
import {
  evaluateMifAnalyticalQualityGate,
  type MifQualityGateSource,
} from "../quality/assessment-quality-gate.js";
import {
  MIF_STRUCTURE_CONFIRMED_ANCHOR_STATUSES,
  resolveStructureConfirmedAnchorGate,
} from "../quality/structure-confirmed-anchors.js";
import {
  MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
  MIF_MARKET_STRUCTURE_CONTRACT_ID,
  MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
  MIF_MARKET_STRUCTURE_ENGINE_ID,
  MIF_MARKET_STRUCTURE_ENGINE_VERSION,
  MIF_MARKET_STRUCTURE_POLICY_ID,
  MIF_MARKET_STRUCTURE_POLICY_VERSION,
} from "./contracts.js";
import { buildCanonicalSwingGraph } from "./swing-graph.js";
import type {
  MifMarketStructureAssessment,
  MifMarketStructureStatus,
  MifStructureBias,
  MifStructureEventRef,
  MifStructureSwingRef,
} from "./types.js";

export type MifStructurePointInTimeMode = "live" | "strict" | "retrospective";

export interface AssessMifMarketStructureInput {
  candles: readonly MifCanonicalCandle[];
  providerSymbol: string;
  timeframe: string;
  instrument?: MifCanonicalInstrument | null;
  quality:
    | { kind: "step1-data-integrity"; assessment: MifStep1DataIntegrityAssessment }
    | null;
  structureParams?: Partial<StructureRuleParams>;
  assessmentTimestamp?: string;
  assessmentId?: string;
  /**
   * P02-F002 — strict requires valid as-of + comparable close authority.
   * retrospective may retain estimated timing with explicit UNKNOWN availability.
   * live (default) withholds future rows and rows without close authority.
   */
  pointInTimeMode?: MifStructurePointInTimeMode;
}

function mapBias(trend: string): MifStructureBias {
  switch (trend) {
    case "BULLISH":
      return "BULLISH";
    case "BEARISH":
      return "BEARISH";
    case "RANGE":
      return "RANGING";
    default:
      return "UNKNOWN";
  }
}

function inputIdentity(parts: Record<string, unknown>): string {
  return createHash("sha256").update(stableSerialize(parts)).digest("hex");
}

/**
 * Dedicated market-structure assessment from HFM_MT5 canonical candles.
 */
export function assessMifMarketStructure(
  input: AssessMifMarketStructureInput,
): MifMarketStructureAssessment {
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
    status: MifMarketStructureStatus,
    reason: string,
  ): MifMarketStructureAssessment => {
    const id = inputIdentity({
      contractId: MIF_MARKET_STRUCTURE_CONTRACT_ID,
      contractVersion: MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
      providerSymbol,
      timeframe,
      status,
      reason,
      candleCount: input.candles?.length ?? 0,
    });
    return {
      contractId: MIF_MARKET_STRUCTURE_CONTRACT_ID,
      contractVersion: MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
      scope: "phase5d6-market-structure",
      assessmentId: input.assessmentId ?? `ms:${id.slice(0, 16)}`,
      inputIdentity: id,
      providerId: MIF_PROVIDER_ID,
      providerSymbol,
      timeframe,
      instrument,
      policyId: MIF_MARKET_STRUCTURE_POLICY_ID,
      policyVersion: MIF_MARKET_STRUCTURE_POLICY_VERSION,
      engineId: MIF_MARKET_STRUCTURE_ENGINE_ID,
      engineVersion: MIF_MARKET_STRUCTURE_ENGINE_VERSION,
      assessmentTimestamp,
      status,
      bias: "UNKNOWN",
      causalRuleId: null,
      confirmedSwingCount: 0,
      provisionalSwingCount: 0,
      swings: [],
      events: [],
      canonicalSwingGraph: null,
      primaryRef: null,
      qualityRef,
      diagnosticsSummary: reason,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalStructureInformationOnly: true,
    };
  };

  if (!providerSymbol || !timeframe) {
    return empty("BLOCKED", "providerSymbol and timeframe required");
  }
  // MS-003: confirmed publication only when gate allows VALID|WARNING anchors.
  const anchorGate = resolveStructureConfirmedAnchorGate(gate);
  if (anchorGate.kind === "fail_closed") {
    return empty(anchorGate.status, anchorGate.reason);
  }
  if (anchorGate.kind === "withhold_confirmed") {
    return empty(anchorGate.status, anchorGate.reason);
  }

  // P02-F002: CLOSED label alone is insufficient. Bind comparable close + as-of.
  const pitMode: MifStructurePointInTimeMode = input.pointInTimeMode ?? "live";
  const asOfSec = (() => {
    const ms = Date.parse(assessmentTimestamp);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  })();
  if (pitMode === "strict" && asOfSec == null) {
    return empty("BLOCKED", "AS_OF_REQUIRED_FOR_STRICT_POINT_IN_TIME");
  }
  const asOfBoundCandles = input.candles.filter((c) => {
    const close =
      typeof c.closeTimeSec === "number" && Number.isFinite(c.closeTimeSec)
        ? c.closeTimeSec
        : deriveCloseTimeSec(c.openTimeSec, timeframe);
    if (pitMode !== "retrospective") {
      // Live/strict: require comparable close authority (no retain without proof).
      if (close == null) return false;
      if (asOfSec != null && close > asOfSec) return false;
      if (asOfSec != null && typeof c.openTimeSec === "number" && c.openTimeSec > asOfSec) {
        return false;
      }
      // Strict: also withhold revisions available after as-of when known.
      if (pitMode === "strict" && asOfSec != null) {
        const availableRaw = (c as { availableAt?: unknown }).availableAt;
        let availableAt: number | null = null;
        if (typeof availableRaw === "number" && Number.isFinite(availableRaw)) {
          availableAt =
            availableRaw > 1_000_000_000_000
              ? Math.floor(availableRaw / 1000)
              : Math.trunc(availableRaw);
        } else if (typeof availableRaw === "string" && availableRaw.trim()) {
          const ms = Date.parse(availableRaw);
          if (Number.isFinite(ms)) availableAt = Math.floor(ms / 1000);
        }
        if (availableAt != null && availableAt > asOfSec) return false;
      }
      return true;
    }
    // Retrospective: keep rows; availability remains UNKNOWN when authority missing.
    if (asOfSec != null && typeof c.openTimeSec === "number" && c.openTimeSec > asOfSec) {
      return false;
    }
    return true;
  });
  if (asOfBoundCandles.length === 0 && (input.candles?.length ?? 0) > 0) {
    return empty("BLOCKED", "AS_OF_NO_ELIGIBLE_CLOSED_OBSERVATIONS");
  }

  const adapted = mifCandlesToStructureCandles({
    candles: asOfBoundCandles,
    providerSymbol,
    timeframe,
  });
  if (adapted.blocking || !adapted.ok) {
    return empty(
      "INSUFFICIENT_DATA",
      adapted.issues[0]?.message ?? "structure candle adapter blocked",
    );
  }

  // Internal: retain full swing history for causal classification (publish cap applied later).
  const swingsInternal = detectSwings(
    adapted.structureCandles,
    adapted.closedCount,
    params,
    false, // never confirm with forming
    { skipMaxSwingsCap: true },
  );
  const classifications = classifyConfirmedSwings(swingsInternal, params);
  const classById = new Map(classifications.map((c) => [c.swingId, c]));
  const confirmedInternal = swingsInternal.filter((s) => s.status === "CONFIRMED");
  const tipTrendState = resolveTrendState(confirmedInternal.length, classifications, params);

  // P2 MS-001: causal events — never pass terminal tipTrendState into historical scan.
  const causal = detectStructureEventsCausal(
    adapted.structureCandles,
    adapted.closedCount,
    swingsInternal,
    params,
    false,
  );

  const mapSwingRef = (s: (typeof swingsInternal)[number]): MifStructureSwingRef => {
    const cls = classById.get(s.id);
    const status =
      s.status === "CONFIRMED"
        ? "CONFIRMED"
        : s.status === "PROVISIONAL"
          ? "PROVISIONAL"
          : "UNCONFIRMED";
    const confirmedAtIndex =
      typeof s.confirmedAtIndex === "number" ? s.confirmedAtIndex : null;
    const confirmedAtOpenTimeSec =
      typeof s.confirmedAtTime === "number" ? s.confirmedAtTime : null;
    const classification = (cls?.label as MifStructureSwingRef["classification"]) ?? null;
    const priorSwingId = cls?.priorSwingId ?? null;
    const priorPrice =
      cls && typeof cls.priorPrice === "number" ? cls.priorPrice : null;
    const classificationEvidence =
      classification != null && Array.isArray(cls?.evidence)
        ? [...cls!.evidence]
        : null;
    // P02-F004: separate estimated confirmation close from known revision availability.
    const stepSec = resolveTimeframeDurationSec(timeframe);
    const confirmationCloseTime =
      status === "CONFIRMED" && confirmedAtOpenTimeSec != null && stepSec != null
        ? confirmedAtOpenTimeSec + stepSec
        : null;
    const pivotCandle = asOfBoundCandles.find((c) => c.openTimeSec === s.time) ?? null;
    const confirmCandle =
      status === "CONFIRMED" && confirmedAtOpenTimeSec != null
        ? asOfBoundCandles.find((c) => c.openTimeSec === confirmedAtOpenTimeSec) ?? null
        : null;
    const parseAvail = (c: MifCanonicalCandle | null): number | null => {
      if (!c) return null;
      const raw = (c as { availableAt?: unknown }).availableAt;
      if (typeof raw === "number" && Number.isFinite(raw)) {
        return raw > 1_000_000_000_000 ? Math.floor(raw / 1000) : Math.trunc(raw);
      }
      if (typeof raw === "string" && raw.trim()) {
        const ms = Date.parse(raw);
        return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
      }
      return null;
    };
    const pivotAvail = parseAvail(pivotCandle);
    const confirmAvail = parseAvail(confirmCandle);
    // Right-window dependency closes (fractal right side) when indices known.
    const rightDeps: number[] = [];
    if (status === "CONFIRMED" && typeof confirmedAtIndex === "number") {
      for (let i = s.index; i <= confirmedAtIndex; i += 1) {
        const dep = asOfBoundCandles.find((c) => c.openTimeSec === adapted.structureCandles[i]?.time);
        const depClose =
          dep && typeof dep.closeTimeSec === "number"
            ? dep.closeTimeSec
            : dep
              ? deriveCloseTimeSec(dep.openTimeSec, timeframe)
              : null;
        if (depClose != null) rightDeps.push(depClose);
        const depAvail = parseAvail(dep ?? null);
        if (depAvail != null) rightDeps.push(depAvail);
      }
    }
    const knownAvailTimes = [pivotAvail, confirmAvail].filter(
      (n): n is number => typeof n === "number",
    );
    const hasAllRevisionAvailability =
      status === "CONFIRMED"
      && pivotAvail != null
      && (confirmCandle == null || confirmAvail != null);
    const estimatedCloseTimes = [
      confirmationCloseTime,
      ...rightDeps.filter((n) => Number.isFinite(n)),
    ].filter((n): n is number => typeof n === "number");
    const evidenceUsableTime =
      status === "CONFIRMED" && hasAllRevisionAvailability && estimatedCloseTimes.length
        ? Math.max(...estimatedCloseTimes, ...knownAvailTimes)
        : null;
    const availableTime =
      knownAvailTimes.length > 0 ? Math.max(...knownAvailTimes) : null;
    const sourceRevision = pivotCandle
      ? computeObservationRevisionKey({
          time: pivotCandle.openTimeSec,
          open: pivotCandle.open,
          high: pivotCandle.high,
          low: pivotCandle.low,
          close: pivotCandle.close,
          candleState: pivotCandle.candleState,
          availableAt: (pivotCandle as { availableAt?: string | number | null }).availableAt,
          timebase: pivotCandle.timebase,
        })
      : null;
    const availabilityReasonCodes: string[] = [];
    if (confirmationCloseTime != null) {
      availabilityReasonCodes.push("CONFIRMATION_CLOSE_ESTIMATED_NOMINAL");
    }
    if (!hasAllRevisionAvailability) {
      availabilityReasonCodes.push("REVISION_AVAILABILITY_UNKNOWN");
    }
    if (stepSec == null) availabilityReasonCodes.push("TIMEFRAME_DURATION_UNSUPPORTED");
    if (evidenceUsableTime != null) {
      availabilityReasonCodes.push("USABLE_TIME_FROM_DEPENDENCY_MAX");
    }
    return {
      swingId: s.id,
      kind: s.kind,
      status,
      price: s.price,
      openTimeSec: s.time,
      candleIndex: s.index,
      confirmedAtIndex: status === "CONFIRMED" ? confirmedAtIndex : null,
      confirmedAtOpenTimeSec: status === "CONFIRMED" ? confirmedAtOpenTimeSec : null,
      classification,
      priorSwingId,
      // MS-008: verbatim fractal evidence — never invent/rewrite labels.
      evidence: Array.isArray(s.evidence) ? [...s.evidence] : [],
      classificationEvidence,
      priorPrice,
      comparableEventTime: s.time,
      confirmationCloseTime,
      availableTime,
      evidenceUsableTime,
      timebaseAuthority:
        hasAllRevisionAvailability && stepSec != null
          ? "REVISION_AND_NOMINAL_CLOSE"
          : stepSec != null
            ? "SERIES_NOMINAL_DURATION_ESTIMATE_ONLY"
            : "UNKNOWN",
      sourceRevision,
      // Nominal close alone must never become KNOWN availability.
      availabilityStatus: evidenceUsableTime != null ? "KNOWN" : "UNKNOWN",
      availabilityReasonCodes,
    };
  };

  // MS-002: full internal uncapped collection for canonical graph (before publish cap).
  const swingsFull: MifStructureSwingRef[] = swingsInternal.map(mapSwingRef);

  // Publication retention: maxSwings / maxEvents (events already capped in causal API).
  const swingsRaw =
    swingsInternal.length > params.maxSwings
      ? swingsInternal.slice(swingsInternal.length - params.maxSwings)
      : swingsInternal;

  const swings: MifStructureSwingRef[] = swingsRaw.map(mapSwingRef);

  // P02-F001: fingerprint the exact adapted closed series consumed by swings — never the
  // unadapted raw CLOSED prefix sliced by adapted.closedCount.
  const consumedStructureCandles = adapted.structureCandles.slice(0, adapted.closedCount);
  const canonicalSwingGraph = buildCanonicalSwingGraph({
    providerSymbol,
    timeframe,
    closedCount: adapted.closedCount,
    candles: consumedStructureCandles.map((c) => ({
      time: c.time,
      openTimeSec: c.time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      isClosed: true,
      closed: true,
      candleState: "CLOSED",
    })),
    structureParams: params,
    qualityRef,
    swingsFull,
  });

  const eventStepSec = resolveTimeframeDurationSec(timeframe);
  const events: MifStructureEventRef[] = causal.events.map((e) => {
    const confirmationCloseTime =
      e.status === "CONFIRMED" && eventStepSec != null
        ? e.breakCandleTime + eventStepSec
        : null;
    const breakCandle =
      asOfBoundCandles.find((c) => c.openTimeSec === e.breakCandleTime) ?? null;
    const levelSwing =
      swingsFull.find((s) => s.swingId === (e.levelSwingId ?? ""))
      ?? null;
    const parseAvail = (c: MifCanonicalCandle | null): number | null => {
      if (!c) return null;
      const raw = (c as { availableAt?: unknown }).availableAt;
      if (typeof raw === "number" && Number.isFinite(raw)) {
        return raw > 1_000_000_000_000 ? Math.floor(raw / 1000) : Math.trunc(raw);
      }
      if (typeof raw === "string" && raw.trim()) {
        const ms = Date.parse(raw);
        return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
      }
      return null;
    };
    const breakAvail = parseAvail(breakCandle);
    const levelUsable =
      levelSwing && typeof levelSwing.evidenceUsableTime === "number"
        ? levelSwing.evidenceUsableTime
        : null;
    const levelKnown = levelSwing?.availabilityStatus === "KNOWN";
    const hasRevisionProof = breakAvail != null && (levelSwing == null || levelKnown);
    const evidenceUsableTime =
      e.status === "CONFIRMED" && hasRevisionProof
        ? Math.max(
            ...[confirmationCloseTime, breakAvail, levelUsable].filter(
              (n): n is number => typeof n === "number",
            ),
          )
        : null;
    const reasons: string[] = [];
    if (confirmationCloseTime != null) reasons.push("BREAK_CLOSE_ESTIMATED_NOMINAL");
    if (!hasRevisionProof) reasons.push("REVISION_OR_REFERENCE_AVAILABILITY_UNKNOWN");
    if (evidenceUsableTime != null) reasons.push("USABLE_TIME_FROM_DEPENDENCY_MAX");
    return {
      eventId: e.id,
      eventKey: e.eventKey,
      type: e.type === "CHOCH" ? "CHOCH" : "BOS",
      direction: e.direction === "BEARISH" ? "BEARISH" : "BULLISH",
      status: e.status === "CONFIRMED" ? "CONFIRMED" : "CANDIDATE",
      priceLevel: e.level,
      priorLevelSwingId: e.levelSwingId ?? null,
      breakOpenTimeSec: e.breakCandleTime,
      breakCandleIndex: e.breakCandleIndex,
      trendStateAtEvent: e.trendStateAtEvent ?? null,
      levelSwingPivotIndex:
        typeof e.levelSwingPivotIndex === "number" ? e.levelSwingPivotIndex : null,
      levelSwingConfirmedAtIndex:
        typeof e.levelSwingConfirmedAtIndex === "number" ? e.levelSwingConfirmedAtIndex : null,
      causalRuleId: e.causalRuleId ?? MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
      comparableEventTime: e.breakCandleTime,
      confirmationCloseTime,
      availableTime: breakAvail,
      evidenceUsableTime,
      timebaseAuthority: hasRevisionProof
        ? "REVISION_AND_NOMINAL_CLOSE"
        : eventStepSec != null
          ? "SERIES_NOMINAL_DURATION_ESTIMATE_ONLY"
          : "UNKNOWN",
      sourceRevision: null,
      availabilityStatus: evidenceUsableTime != null ? "KNOWN" : "UNKNOWN",
      availabilityReasonCodes: reasons,
    };
  });

  const confirmed = swings.filter((s) => s.status === "CONFIRMED");
  const provisional = swings.filter((s) => s.status === "PROVISIONAL");

  // MS-008: diagnostic-only provenance inconsistency checks (do not change status).
  const provenanceDiagnostics: string[] = [];
  const swingIdSet = new Set(swingsFull.map((s) => s.swingId));
  for (const s of swingsFull) {
    if (s.classification != null && !s.priorSwingId) {
      provenanceDiagnostics.push(
        `PROVENANCE_CLASSIFICATION_WITHOUT_PRIOR:${s.swingId}`,
      );
    }
    if (s.classification != null && (s.priorPrice == null || !Number.isFinite(s.priorPrice))) {
      provenanceDiagnostics.push(
        `PROVENANCE_CLASSIFICATION_WITHOUT_PRIOR_PRICE:${s.swingId}`,
      );
    }
    if (s.status !== "CONFIRMED" && s.classification != null) {
      provenanceDiagnostics.push(
        `PROVENANCE_PROVISIONAL_WITH_CLASSIFICATION:${s.swingId}`,
      );
    }
    if (s.classification != null && s.priorSwingId && !swingIdSet.has(s.priorSwingId)) {
      provenanceDiagnostics.push(
        `PROVENANCE_PRIOR_SWING_UNMATCHED:${s.swingId}->${s.priorSwingId}`,
      );
    }
  }

  let primaryRef: MifMarketStructureAssessment["primaryRef"] = null;
  if (confirmed.length) {
    const tip = confirmed[confirmed.length - 1]!;
    primaryRef = {
      refId: tip.swingId,
      refType: tip.kind === "HIGH" ? "SWING_HIGH" : "SWING_LOW",
      refSide: tip.kind === "HIGH" ? "BUY_SIDE" : "SELL_SIDE",
      price: tip.price,
      confirmed: true,
      openTimeSec: tip.openTimeSec,
    };
  }

  let status: MifMarketStructureStatus = "VALID";
  if (confirmedInternal.length < params.minConfirmedSwingsForTrend) {
    status = "INSUFFICIENT_DATA";
  } else if (gate.qualityStatus === "WARNING" || gate.qualityStatus === "DEGRADED") {
    status = gate.qualityStatus === "DEGRADED" ? "DEGRADED" : "WARNING";
  } else if (tipTrendState === "UNKNOWN") {
    status = "WARNING";
  }

  // Tip bias from tip/terminal classification.
  // MS-007 publishes events newest-first — tip CHOCH is index 0, not length-1.
  let bias = mapBias(tipTrendState);
  const tipEvt = events.length ? events[0] : null;
  if (tipEvt?.type === "CHOCH" && tipEvt.status === "CONFIRMED") {
    bias = "TRANSITION";
  }

  const id = inputIdentity({
    contractId: MIF_MARKET_STRUCTURE_CONTRACT_ID,
    contractVersion: MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
    engineId: MIF_MARKET_STRUCTURE_ENGINE_ID,
    engineVersion: MIF_MARKET_STRUCTURE_ENGINE_VERSION,
    policyId: MIF_MARKET_STRUCTURE_POLICY_ID,
    policyVersion: MIF_MARKET_STRUCTURE_POLICY_VERSION,
    causalRuleId: CAUSAL_STRUCTURE_RULE_ID,
    providerSymbol,
    timeframe,
    closedCount: adapted.closedCount,
    swingIds: swings.map((s) => s.swingId),
    eventKeys: events.map((e) => e.eventKey),
    bias,
  });

  const diagBase =
    `bias=${bias}; confirmed=${confirmed.length}; provisional=${provisional.length}; events=${events.length}`
    + `; causal=${CAUSAL_STRUCTURE_RULE_ID}`
    + `; graphSwings=${canonicalSwingGraph.swings.length}`
    + `; formingExcluded=${adapted.issues.filter((i) => i.code === "FORMING_EXCLUDED").length}`;
  const diagnosticsSummary = provenanceDiagnostics.length
    ? `${diagBase}; provenanceDiagnostics=${provenanceDiagnostics.join(",")}`
    : diagBase;

  return {
    contractId: MIF_MARKET_STRUCTURE_CONTRACT_ID,
    contractVersion: MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
    scope: "phase5d6-market-structure",
    assessmentId: input.assessmentId ?? `ms:${id.slice(0, 16)}`,
    inputIdentity: id,
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    timeframe,
    instrument,
    policyId: MIF_MARKET_STRUCTURE_POLICY_ID,
    policyVersion: MIF_MARKET_STRUCTURE_POLICY_VERSION,
    engineId: MIF_MARKET_STRUCTURE_ENGINE_ID,
    engineVersion: MIF_MARKET_STRUCTURE_ENGINE_VERSION,
    assessmentTimestamp,
    status,
    bias,
    causalRuleId: MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
    confirmedSwingCount: confirmed.length,
    provisionalSwingCount: provisional.length,
    swings,
    events,
    canonicalSwingGraph,
    primaryRef,
    qualityRef,
    diagnosticsSummary,
    provenanceDiagnostics,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalStructureInformationOnly: true,
  };
}
