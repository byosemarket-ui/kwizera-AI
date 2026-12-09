/**
 * Phase 5D Step 8 / MP4 Phase 4 Step 4.2 — Liquidity Sweep Opportunity Detector.
 * Confirmed A3 sweep-event + CLOSED reclaim; side-specific excursion vocabulary.
 * Distinguishes reclaim (sweep) from acceptance beyond the reference (breakout continuation).
 * Price-structure only — does not claim resting stop orders.
 */
import { MIF_OPPORTUNITY_DETECTION_POLICY_VERSION } from "../contracts.js";
import { buildOpportunityCandidate } from "../build-candidate.js";
import type {
  MifOpportunityDetectionContext,
  MifOpportunityDetector,
  MifOpportunityDirection,
} from "../types.js";
import {
  MIF_LIQUIDITY_SWEEP_DETECTOR_ID,
  MIF_LIQUIDITY_SWEEP_DETECTOR_VERSION,
} from "./contracts.js";
import {
  collectOptionalMissingWarnings,
  findEvidenceByFamily,
  findEvidenceById,
  isPresentUsable,
  noteValue,
  resolveMtfView,
  resolveRegimeView,
} from "./shared.js";

const STRATEGY_ID = "LIQUIDITY_SWEEP" as const;
const STRATEGY_DEFINITION_VERSION = "1.1.1";

const SELL_SIDE_TYPES = new Set(["SWING_LOW", "EQUAL_LOW", "SUPPORT", "RANGE_FLOOR", "SELL_SIDE"]);
const BUY_SIDE_TYPES = new Set(["SWING_HIGH", "EQUAL_HIGH", "RESISTANCE", "RANGE_CEILING", "BUY_SIDE"]);

function parseReference(notes: string | undefined): {
  refId: string | null;
  refType: string | null;
  refSide: "SELL_SIDE" | "BUY_SIDE" | "UNKNOWN";
  confirmed: boolean;
  arbitrary: boolean;
  invalid: boolean;
  temporalOk: boolean;
  temporalExplicit: boolean;
  eventId: string | null;
  analyticalEligible: boolean | null;
} {
  const refId =
    noteValue(notes, "refId")
    ?? noteValue(notes, "referenceId")
    ?? noteValue(notes, "swingId");
  const refType =
    noteValue(notes, "refType")
    ?? noteValue(notes, "swingType")
    ?? noteValue(notes, "type");
  const sideRaw = noteValue(notes, "refSide") ?? noteValue(notes, "side");
  let refSide: "SELL_SIDE" | "BUY_SIDE" | "UNKNOWN" = "UNKNOWN";
  if (sideRaw === "SELL_SIDE" || sideRaw === "SELL") refSide = "SELL_SIDE";
  else if (sideRaw === "BUY_SIDE" || sideRaw === "BUY") refSide = "BUY_SIDE";
  else if (refType && SELL_SIDE_TYPES.has(refType)) refSide = "SELL_SIDE";
  else if (refType && BUY_SIDE_TYPES.has(refType)) refSide = "BUY_SIDE";

  const confirmed =
    noteValue(notes, "confirmed") === "TRUE"
    || noteValue(notes, "swingState") === "CONFIRMED"
    || noteValue(notes, "lifecycle") === "CONFIRMED"
    || noteValue(notes, "lifecycle") === "RECLAIMED"
    || noteValue(notes, "lifecycle") === "SWEPT"
    || noteValue(notes, "confirmationStatus") === "CONFIRMED";
  const quality = noteValue(notes, "refQuality") ?? noteValue(notes, "quality") ?? "VALID";
  const arbitrary =
    noteValue(notes, "arbitrary") === "TRUE"
    || quality === "ARBITRARY";
  const invalid =
    quality === "INVALID"
    || quality === "MISSING"
    || noteValue(notes, "invalid") === "TRUE"
    || noteValue(notes, "invalidated") === "TRUE";
  const temporal =
    noteValue(notes, "temporalOrder")
    ?? noteValue(notes, "refEstablished");
  const temporalExplicit = temporal != null;
  const temporalOk =
    temporal === "VALID"
    || temporal === "BEFORE_SWEEP"
    || temporal === "BEFORE";
  const eventId = noteValue(notes, "eventId") ?? noteValue(notes, "sweepEventId");
  const eligRaw = noteValue(notes, "analyticalEligible");
  const analyticalEligible =
    eligRaw === "TRUE" ? true : eligRaw === "FALSE" ? false : null;
  return {
    refId,
    refType,
    refSide,
    confirmed,
    arbitrary,
    invalid,
    temporalOk,
    temporalExplicit,
    eventId,
    analyticalEligible,
  };
}

function parseSweepCandle(notes: string | undefined): {
  excursion: string | null;
  reclaim: string | null;
  closeState: string | null;
  accepted: boolean | null;
  reject: string | null;
  sweepPhase: string | null;
  againstReferenceId: string | null;
  confirmationStatus: string | null;
} {
  const excursion = noteValue(notes, "excursion");
  const reclaim = noteValue(notes, "reclaim");
  const closeState = noteValue(notes, "closeState");
  const acceptedRaw = noteValue(notes, "accepted");
  const accepted = acceptedRaw === "TRUE" ? true : acceptedRaw === "FALSE" ? false : null;
  const reject =
    noteValue(notes, "reject")
    ?? noteValue(notes, "rejection")
    ?? noteValue(notes, "retestResult");
  const sweepPhase = noteValue(notes, "sweepPhase") ?? noteValue(notes, "phase");
  const againstReferenceId =
    noteValue(notes, "againstReferenceId")
    ?? noteValue(notes, "againstRefId");
  const confirmationStatus = noteValue(notes, "confirmationStatus");
  return {
    excursion,
    reclaim,
    closeState,
    accepted,
    reject,
    sweepPhase,
    againstReferenceId,
    confirmationStatus,
  };
}

function evaluateLiquiditySweep(context: MifOpportunityDetectionContext): {
  candidate: ReturnType<typeof buildOpportunityCandidate> | null;
  warnings?: string[];
  diagnostics?: string;
} {
  const warnings = collectOptionalMissingWarnings(context, ["ls.liquidity_ref", "ls.regime"]);
  const regime = resolveRegimeView(context);
  const mtf = resolveMtfView(context, ["ls.mtf"]);

  if (regime.status === "BLOCKED" || regime.status === "INSUFFICIENT_DATA") {
    return {
      candidate: null,
      warnings,
      diagnostics: `regime status ${regime.status} blocks liquidity-sweep evaluation`,
    };
  }

  // P04-F007 — A3-first for current strict production.
  const liqRefEv =
    findEvidenceById(context, "ls.liquidity_ref")
    ?? findEvidenceByFamily(context, "LIQUIDITY_REFERENCE");
  const structureEv =
    findEvidenceById(context, "ls.structure")
    ?? findEvidenceByFamily(context, "MARKET_STRUCTURE");

  const a3Present = isPresentUsable(liqRefEv);
  const a3Withheld =
    !!liqRefEv
    && !isPresentUsable(liqRefEv)
    && (liqRefEv.presence === "PRESENT" || liqRefEv.qualityStatus === "DEGRADED" || liqRefEv.qualityStatus === "WARNING");

  if (a3Withheld) {
    return {
      candidate: null,
      warnings: [...warnings, "dedicated LIQUIDITY_REFERENCE present but unusable — not bypassed via MARKET_STRUCTURE"],
      diagnostics: "A3 liquidity reference withheld — fail closed for strict sweep qualification",
    };
  }

  let refSource: "A3" | "MS_LEGACY" | null = null;
  let refNotes: string | undefined;
  if (a3Present) {
    refSource = "A3";
    refNotes = liqRefEv!.notes;
    warnings.push(
      "dedicated LIQUIDITY_REFERENCE event path (price-based reference, not proof of resting orders)",
    );
  } else if (isPresentUsable(structureEv)) {
    // Legacy reader path — readable but not current strict A3 qualification.
    refSource = "MS_LEGACY";
    refNotes = structureEv!.notes;
    warnings.push(
      "LIQUIDITY_REFERENCE absent — legacy MARKET_STRUCTURE descriptive reference only (not current strict A3 event)",
    );
  } else {
    return {
      candidate: null,
      warnings,
      diagnostics: "no usable LIQUIDITY_REFERENCE or MARKET_STRUCTURE reference evidence",
    };
  }

  if (structureEv?.candleState === "STALE" && refSource === "MS_LEGACY") {
    return {
      candidate: null,
      warnings: [...warnings, "structure/reference evidence STALE"],
      diagnostics: "stale liquidity reference rejected",
    };
  }

  const ref = parseReference(refNotes);
  if (ref.invalid) {
    return {
      candidate: null,
      warnings: [...warnings, "liquidity/structure reference invalid"],
      diagnostics: "invalid reference rejected",
    };
  }
  if (ref.arbitrary) {
    return {
      candidate: null,
      warnings: [...warnings, "arbitrary high/low without validated reference rejected"],
      diagnostics: "arbitrary reference is not a meaningful liquidity reference",
    };
  }
  if (!ref.refId) {
    return {
      candidate: null,
      warnings: [...warnings, "missing stable reference identity"],
      diagnostics: "reference identity required — do not fabricate liquidity pools",
    };
  }
  if (!ref.confirmed) {
    return {
      candidate: null,
      warnings: [...warnings, "unconfirmed swing/reference — wick-alone is insufficient"],
      diagnostics: "reference must be confirmed before sweep evaluation",
    };
  }
  if (refSource === "A3") {
    if (!ref.temporalExplicit || !ref.temporalOk) {
      return {
        candidate: null,
        warnings: [...warnings, "missing or invalid temporal order for A3 sweep event"],
        diagnostics: "computed temporal proof required for current strict sweep qualification",
      };
    }
    // Positive proof required — missing analyticalEligible is not eligibility.
    if (ref.analyticalEligible !== true) {
      return {
        candidate: null,
        warnings: [...warnings, "A3 event analyticalEligible missing or FALSE"],
        diagnostics: "A3 sweep event not analytically eligible",
      };
    }
    if (!ref.eventId) {
      return {
        candidate: null,
        warnings: [...warnings, "missing A3 sweep eventId"],
        diagnostics: "exact A3 sweep event identity required for current strict qualification",
      };
    }
  } else {
    // Legacy MS path: missing temporal allowed for readability but cannot become DETECTED.
    if (ref.temporalExplicit && !ref.temporalOk) {
      return {
        candidate: null,
        warnings: [...warnings, "reference temporal order invalid relative to sweep"],
        diagnostics: "reference must exist before the sweep event when temporal order is represented",
      };
    }
  }
  if (ref.refSide === "UNKNOWN") {
    return {
      candidate: null,
      warnings,
      diagnostics: "cannot resolve buy-side vs sell-side liquidity reference type",
    };
  }

  // Optional continuity: when MS also present, differing descriptive primary is allowed
  // if A3 event binds againstReferenceId / eventId. Only reject hard identity mismatch
  // when candle againstReferenceId conflicts with event ref.
  if (refSource === "A3" && isPresentUsable(structureEv)) {
    warnings.push("MARKET_STRUCTURE retained as structural context — descriptive primary need not equal event ref");
  }

  const candleEv =
    findEvidenceById(context, "ls.candle")
    ?? findEvidenceByFamily(context, "CANDLE_CONFIRMATION");
  if (!isPresentUsable(candleEv)) {
    return {
      candidate: null,
      warnings,
      diagnostics: "candle confirmation evidence absent — sweep/reclaim cannot be validated",
    };
  }
  if (candleEv!.candleState === "STALE") {
    return {
      candidate: null,
      warnings: [...warnings, "sweep candle evidence STALE"],
      diagnostics: "stale sweep candle rejected",
    };
  }

  const candle = parseSweepCandle(candleEv!.notes);

  if (refSource === "A3") {
    if (!candle.againstReferenceId) {
      return {
        candidate: null,
        warnings: [...warnings, "missing againstReferenceId on A3 candle confirmation"],
        diagnostics: "exact againstReferenceId continuity required for current strict qualification",
      };
    }
    if (candle.againstReferenceId !== ref.refId) {
      return {
        candidate: null,
        warnings: [...warnings, `againstReferenceId=${candle.againstReferenceId} != refId=${ref.refId}`],
        diagnostics: "candle observation does not bind the event reference identity",
      };
    }
  } else if (candle.againstReferenceId && candle.againstReferenceId !== ref.refId) {
    return {
      candidate: null,
      warnings: [...warnings, `againstReferenceId=${candle.againstReferenceId} != refId=${ref.refId}`],
      diagnostics: "candle observation does not bind the event reference identity",
    };
  }

  if (
    candle.closeState === "FORMING"
    || candleEv!.candleState === "FORMING"
    || candle.confirmationStatus === "PROVISIONAL"
  ) {
    return {
      candidate: null,
      warnings: [...warnings, "FORMING/provisional candle cannot confirm reclaim"],
      diagnostics: "FORMING candle is not CLOSED reclaim confirmation",
    };
  }

  const acceptedThrough =
    candle.accepted === true
    || candle.sweepPhase === "ACCEPTED"
    || noteValue(candleEv!.notes, "acceptedThrough") === "TRUE";

  const reclaimed =
    candle.reclaim === "TRUE"
    || candle.reclaim === "RECLAIMED"
    || candle.reclaim === "YES"
    || candle.sweepPhase === "RECLAIMED"
    || candle.sweepPhase === "CONFIRMED";

  // P04-F008 — contradictory accepted + reclaim fail closed.
  if (acceptedThrough && reclaimed) {
    return {
      candidate: null,
      warnings: [...warnings, "contradictory accepted-through and reclaim"],
      diagnostics: "contradictory accepted_through and reclaim — withheld",
    };
  }

  if (acceptedThrough && !reclaimed) {
    return {
      candidate: null,
      warnings: [
        ...warnings,
        "price accepted beyond reference without reclaim — breakout continuation, not a liquidity sweep",
      ],
      diagnostics: "accepted_through invalidation — not a confirmed sweep",
    };
  }

  if (candle.sweepPhase === "FAILED" || candle.sweepPhase === "INVALIDATED") {
    return {
      candidate: null,
      warnings: [...warnings, "failed/invalidated sweep evidence"],
      diagnostics: "failed sweep does not create a confirmed candidate",
    };
  }

  const excursionBelow =
    candle.excursion === "BELOW"
    || candle.excursion === "BEYOND_LOW"
    || candle.sweepPhase === "EXCURSION_BELOW";
  const excursionAbove =
    candle.excursion === "ABOVE"
    || candle.excursion === "BEYOND_HIGH"
    || candle.sweepPhase === "EXCURSION_ABOVE";

  // Ambiguous legacy BEYOND without side context is insufficient.
  if (!excursionBelow && !excursionAbove) {
    return {
      candidate: null,
      warnings: [...warnings, "missing side-specific excursion beyond liquidity reference"],
      diagnostics: "no validated excursion beyond reference",
    };
  }

  if (candle.reclaim === "PENDING" || candle.sweepPhase === "EXCURSION" || candle.sweepPhase === "PENDING") {
    return {
      candidate: null,
      warnings: [...warnings, "sweep in progress — reclaim confirmation incomplete"],
      diagnostics: "reclaim pending — not a confirmed sweep candidate",
    };
  }
  if (!reclaimed) {
    return {
      candidate: null,
      warnings: [...warnings, "excursion without reclaim — insufficient for confirmed sweep"],
      diagnostics: "missing reclaim evidence after excursion",
    };
  }

  const closed =
    candle.closeState === "CLOSED"
    || candleEv!.candleState === "CLOSED";
  if (!closed) {
    return {
      candidate: null,
      warnings,
      diagnostics: "CLOSED candle reclaim/rejection required (wick-only insufficient)",
    };
  }

  let direction: MifOpportunityDirection = "UNKNOWN";
  if (ref.refSide === "SELL_SIDE" && excursionBelow && reclaimed) {
    direction = "BUY";
  } else if (ref.refSide === "BUY_SIDE" && excursionAbove && reclaimed) {
    direction = "SELL";
  } else {
    return {
      candidate: null,
      warnings,
      diagnostics:
        `refSide=${ref.refSide} excursion=${candle.excursion} does not form a coherent sweep`,
    };
  }

  // Reject direction only when meaningful (not TOUCH/NONE producer spam).
  if (direction === "BUY" && candle.reject === "DOWN") {
    return {
      candidate: null,
      warnings: [...warnings, "reject=DOWN conflicts with bullish sweep reclaim"],
      diagnostics: "opposing rejection direction — confirmed candidate withheld",
    };
  }
  if (direction === "SELL" && candle.reject === "UP") {
    return {
      candidate: null,
      warnings: [...warnings, "reject=UP conflicts with bearish sweep reclaim"],
      diagnostics: "opposing rejection direction — confirmed candidate withheld",
    };
  }

  if (regime.structure === "RANGING") {
    warnings.push("RANGING alone does not confirm a liquidity sweep");
  }
  if (regime.structure === "TRANSITION") {
    warnings.push("TRANSITION alone does not confirm a liquidity sweep");
  }
  if (regime.structure === "BREAKOUT" || context.regime?.breakoutEvidence?.state === "CONFIRMED") {
    warnings.push("BREAKOUT regime/evidence conflicts with sweep reclaim hypothesis");
  }

  const mtfEv =
    findEvidenceById(context, "ls.mtf")
    ?? findEvidenceByFamily(context, "MULTI_TIMEFRAME_RELATIONSHIP");
  const conflictingEvidenceIds: string[] = [];
  if (mtf.hasConflict || mtf.relation === "CONFLICT" || mtf.relation === "PARTIAL_ALIGNMENT") {
    if (mtfEv) conflictingEvidenceIds.push(mtfEv.evidenceId);
    warnings.push(`conflicting/partial MTF retained: ${mtf.relation}`);
  }
  if (mtf.relation === "POTENTIAL_REVERSAL") {
    if (mtfEv) conflictingEvidenceIds.push(mtfEv.evidenceId);
    warnings.push("MTF POTENTIAL_REVERSAL retained — not treated as sweep confirmation alone");
  }
  const htfConflict =
    (direction === "BUY" && mtf.higherDirection === "DOWN")
    || (direction === "SELL" && mtf.higherDirection === "UP");
  if (htfConflict) {
    if (mtfEv && !conflictingEvidenceIds.includes(mtfEv.evidenceId)) {
      conflictingEvidenceIds.push(mtfEv.evidenceId);
    }
    warnings.push("higher-timeframe direction conflicts with sweep side");
  }

  const structureBreakAgainst =
    structureEv
    && (
      (direction === "BUY" && noteValue(structureEv.notes, "break") === "BOS" && noteValue(structureEv.notes, "bias") === "BEARISH")
      || (direction === "SELL" && noteValue(structureEv.notes, "break") === "BOS" && noteValue(structureEv.notes, "bias") === "BULLISH")
    );
  if (structureBreakAgainst && structureEv) {
    conflictingEvidenceIds.push(structureEv.evidenceId);
    warnings.push("market structure break against sweep direction preserved");
  }

  const regimeConflict =
    regime.structure === "BREAKOUT"
    || context.regime?.breakoutEvidence?.state === "CONFIRMED";

  const strong = reclaimed && closed && refSource === "A3";

  const mtfNeedsConfirmation =
    htfConflict
    || mtf.hasConflict
    || mtf.relation === "CONFLICT"
    || mtf.relation === "POTENTIAL_REVERSAL"
    || mtf.relation === "PARTIAL_ALIGNMENT";

  // Legacy MS-only path never reaches DETECTED under upgraded strict contract.
  const status =
    refSource !== "A3" || !strong || mtfNeedsConfirmation || regimeConflict || !!structureBreakAgainst
      ? "NEEDS_CONFIRMATION"
      : "DETECTED";

  const supportingEvidenceIds = ["ls.structure", "ls.candle", "ls.quality", "ls.liquidity_ref"].filter(
    (id) => isPresentUsable(findEvidenceById(context, id)) || id === "ls.quality",
  );
  for (const e of [structureEv, candleEv, liqRefEv, mtfEv, findEvidenceById(context, "ls.regime")]) {
    if (e && isPresentUsable(e) && !supportingEvidenceIds.includes(e.evidenceId)) {
      supportingEvidenceIds.push(e.evidenceId);
    }
  }

  const thesis =
    direction === "BUY"
      ? "Potential bullish liquidity sweep — excursion below sell-side reference with reclaim"
      : "Potential bearish liquidity sweep — excursion above buy-side reference with reclaim";
  const rationale = [
    `Reference refId=${ref.refId} type=${ref.refType} side=${ref.refSide} source=${refSource} (price-based; not proof of resting orders).`,
    ref.eventId ? `eventId=${ref.eventId}.` : null,
    `Excursion=${candle.excursion}; reclaim=${candle.reclaim}; closeState=${candle.closeState}; accepted=${candle.accepted}.`,
    `Regime structure=${regime.structure} direction=${regime.direction}.`,
    mtf.source !== "absent" ? `MTF relation=${mtf.relation}.` : "MTF optional evidence not supplied.",
    "Wick-only / FORMING / acceptance-through / unconfirmed references never confirm.",
    "Does not claim institutional stop hunts or win probability.",
  ].filter(Boolean).join(" ");

  const candidate = buildOpportunityCandidate({
    context,
    strategyId: STRATEGY_ID,
    detectorId: MIF_LIQUIDITY_SWEEP_DETECTOR_ID,
    detectorVersion: MIF_LIQUIDITY_SWEEP_DETECTOR_VERSION,
    strategyDefinitionVersion: STRATEGY_DEFINITION_VERSION,
    policyVersion: MIF_OPPORTUNITY_DETECTION_POLICY_VERSION,
    direction,
    status,
    thesis,
    rationale,
    supportingEvidenceIds,
    conflictingEvidenceIds,
    requiredConfirmations: ["ls.reject_closed"],
    invalidationConditions: ["ls.accepted_through"],
    knownLimitations: [
      "Dedicated LIQUIDITY_REFERENCE / A3 sweep-event is authoritative for current strict HFM qualification.",
      "Price-based liquidity reference is not direct proof of resting stop orders.",
      "Does not duplicate STEP 5 breakout or STEP 4 reversal detectors.",
      "Analytical candidate only — not executable; not a win probability.",
      "Same-candle reclaim is not proof of sustained reversal.",
    ],
    timeframeRoles: ["INTERMEDIATE_STRUCTURE", "OPPORTUNITY_STRATEGY"],
    quality: null,
    regimeAssessmentId: regime.assessmentId,
    mtfAssessmentId: mtf.assessmentId,
  });

  return {
    candidate,
    warnings,
    diagnostics:
      `liquidity-sweep candidate direction=${direction} status=${status} refId=${ref.refId} source=${refSource}`,
  };
}

export const mifLiquiditySweepDetector: MifOpportunityDetector = {
  detectorId: MIF_LIQUIDITY_SWEEP_DETECTOR_ID,
  strategyId: STRATEGY_ID,
  detectorVersion: MIF_LIQUIDITY_SWEEP_DETECTOR_VERSION,
  policyVersion: MIF_OPPORTUNITY_DETECTION_POLICY_VERSION,
  availabilityStatus: "ACTIVE",
  supportedTimeframeRoles: [
    "INTERMEDIATE_STRUCTURE",
    "OPPORTUNITY_STRATEGY",
    "LOWER_TIMEFRAME_CONFIRMATION",
    "OPTIONAL_ENTRY_REFINEMENT",
  ],
  supportedSymbols: null,
  notes:
    "Phase 4 Step 4.2 — A3-first liquidity sweep; side-specific excursion; CLOSED reclaim; no fabricated pools.",
  placesOrders: false,
  mutatesBroker: false,
  acceptsForExecution: false,
  doesNotApproveAiReasoning: true,
  evaluate: evaluateLiquiditySweep,
};
