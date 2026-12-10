/**
 * Phase 5D Step 10 / Phase 6 Step 6.2 — Momentum Expansion Opportunity Detector.
 * Strict production requires dedicated A5 (mif-momentum) EXPANDING + dedicated A6
 * (mif-price-displacement) confirmed directional displacement with coherent direction.
 * Volatility-only / generic candle-only / regime proxy never create strict candidates.
 */
import { MIF_OPPORTUNITY_DETECTION_POLICY_VERSION } from "../contracts.js";
import { buildOpportunityCandidate } from "../build-candidate.js";
import type {
  MifOpportunityDetectionContext,
  MifOpportunityDetector,
  MifOpportunityDirection,
} from "../types.js";
import {
  MIF_MOMENTUM_EXPANSION_DETECTOR_ID,
  MIF_MOMENTUM_EXPANSION_DETECTOR_VERSION,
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

const STRATEGY_ID = "MOMENTUM_EXPANSION" as const;
const STRATEGY_DEFINITION_VERSION = "1.1.0";

/** Mapped expansion observation labels (notes → detector vocabulary). */
type ExpansionPhase =
  | "MOMENTUM_BUILDING"
  | "MOMENTUM_EXPANDING"
  | "MOMENTUM_WEAKENING"
  | "MOMENTUM_EXHAUSTING"
  | "MOMENTUM_CONFLICTING"
  | "MOMENTUM_STABLE"
  | "MOMENTUM_FLAT"
  | "DISPLACEMENT_CONFIRMED"
  | "INSUFFICIENT_EVIDENCE";

function mapPhase(raw: string | null): ExpansionPhase {
  if (raw === "EXPANDING" || raw === "EXPANSION" || raw === "MOMENTUM_EXPANDING") {
    return "MOMENTUM_EXPANDING";
  }
  if (raw === "DISPLACEMENT_CONFIRMED") {
    return "DISPLACEMENT_CONFIRMED";
  }
  if (raw === "BUILDING" || raw === "MOMENTUM_BUILDING" || raw === "BUILD") {
    return "MOMENTUM_BUILDING";
  }
  // P06-F012 — preserve WEAKENING distinct from EXHAUSTING.
  if (raw === "WEAKENING" || raw === "MOMENTUM_WEAKENING") {
    return "MOMENTUM_WEAKENING";
  }
  if (
    raw === "EXHAUSTING"
    || raw === "EXHAUSTION"
    || raw === "EXHAUSTED"
    || raw === "MOMENTUM_EXHAUSTING"
  ) {
    return "MOMENTUM_EXHAUSTING";
  }
  if (raw === "STABLE" || raw === "MOMENTUM_STABLE") {
    return "MOMENTUM_STABLE";
  }
  if (raw === "FLAT" || raw === "MOMENTUM_FLAT") {
    return "MOMENTUM_FLAT";
  }
  if (raw === "CONFLICTING" || raw === "CONFLICT" || raw === "MOMENTUM_CONFLICTING") {
    return "MOMENTUM_CONFLICTING";
  }
  return "INSUFFICIENT_EVIDENCE";
}

function parseDisplacement(notes: string | undefined): {
  direction: string | null;
  phase: ExpansionPhase;
  atrExpand: boolean | null;
  expand: boolean | null;
  magnitude: string | null;
  closeState: string | null;
  candleOnly: boolean;
  dedicatedA6: boolean;
  dedicatedNonStructural: boolean;
  confirmed: boolean | null;
  regimeProxy: boolean;
  invalid: boolean;
} {
  const direction =
    noteValue(notes, "direction")
    ?? noteValue(notes, "impulseDirection")
    ?? noteValue(notes, "side");
  const phaseRaw =
    noteValue(notes, "phase")
    ?? noteValue(notes, "expansionPhase")
    ?? noteValue(notes, "momentumPhase")
    ?? noteValue(notes, "state");
  const phase = mapPhase(phaseRaw);

  const atrRaw = noteValue(notes, "atrExpand") ?? noteValue(notes, "atrNormExpand");
  const atrExpand =
    atrRaw === "TRUE" || atrRaw === "YES" || atrRaw === "EXPANDING"
      ? true
      : atrRaw === "FALSE" || atrRaw === "NO" || atrRaw === "NONE"
        ? false
        : null;

  const expandRaw = noteValue(notes, "expand") ?? noteValue(notes, "expansion");
  const expand =
    expandRaw === "TRUE" || expandRaw === "YES" || expandRaw === "EXPANDING"
      ? true
      : expandRaw === "FALSE" || expandRaw === "NO"
        ? false
        : null;

  const magnitude =
    noteValue(notes, "magnitude")
    ?? noteValue(notes, "strength")
    ?? noteValue(notes, "atrNorm");

  const closeState = noteValue(notes, "closeState");
  const candleOnly =
    noteValue(notes, "candleOnly") === "TRUE"
    || noteValue(notes, "largeCandleOnly") === "TRUE";
  const dedicatedA6 =
    noteValue(notes, "dedicatedA6") === "TRUE"
    || noteValue(notes, "engine") === "mif-price-displacement"
    || (notes ?? "").includes("engine=mif-price-displacement");
  const dedicatedNonStructural = noteValue(notes, "dedicatedNonStructural") === "TRUE";
  const confirmedRaw = noteValue(notes, "confirmed");
  const confirmed =
    confirmedRaw === "TRUE" ? true : confirmedRaw === "FALSE" ? false : null;
  const regimeProxy =
    (notes ?? "").includes("PARTIAL from regime")
    || noteValue(notes, "PARTIAL") === "TRUE";
  const quality = noteValue(notes, "quality") ?? "VALID";
  const invalid =
    quality === "INVALID"
    || quality === "MISSING"
    || noteValue(notes, "invalid") === "TRUE";

  return {
    direction,
    phase,
    atrExpand,
    expand,
    magnitude,
    closeState,
    candleOnly,
    dedicatedA6,
    dedicatedNonStructural,
    confirmed,
    regimeProxy,
    invalid,
  };
}

function parseVolatility(notes: string | undefined): {
  state: string | null;
  expanding: boolean;
  directional: boolean | null;
  invalid: boolean;
} {
  const state =
    noteValue(notes, "volState")
    ?? noteValue(notes, "state")
    ?? noteValue(notes, "volatility");
  const expanding =
    state === "EXPANDING"
    || state === "HIGH"
    || state === "EXTREME"
    || noteValue(notes, "expand") === "TRUE"
    || noteValue(notes, "volExpand") === "TRUE";
  const dirRaw = noteValue(notes, "directional") ?? noteValue(notes, "hasDirection");
  const directional =
    dirRaw === "TRUE" ? true : dirRaw === "FALSE" ? false : null;
  const quality = noteValue(notes, "quality") ?? "VALID";
  const invalid =
    quality === "INVALID"
    || quality === "MISSING"
    || noteValue(notes, "invalid") === "TRUE";
  return { state, expanding, directional, invalid };
}

function parseDedicatedMomentum(notes: string | undefined): {
  present: boolean;
  direction: string | null;
  phase: ExpansionPhase;
  fabricated: boolean;
  confirmedEligible: boolean | null;
  dedicatedA5: boolean;
  conflicting: boolean;
} {
  if (!notes) {
    return {
      present: false,
      direction: null,
      phase: "INSUFFICIENT_EVIDENCE",
      fabricated: false,
      confirmedEligible: null,
      dedicatedA5: false,
      conflicting: false,
    };
  }
  if (noteValue(notes, "fabricated") === "TRUE") {
    return {
      present: true,
      direction: null,
      phase: "INSUFFICIENT_EVIDENCE",
      fabricated: true,
      confirmedEligible: false,
      dedicatedA5: false,
      conflicting: false,
    };
  }
  const direction = noteValue(notes, "direction");
  const phase = mapPhase(
    noteValue(notes, "phase")
      ?? noteValue(notes, "momentumPhase")
      ?? noteValue(notes, "state"),
  );
  const confirmedEligibleRaw = noteValue(notes, "confirmedEligible");
  const confirmedEligible =
    confirmedEligibleRaw === "TRUE"
      ? true
      : confirmedEligibleRaw === "FALSE"
        ? false
        : null;
  const dedicatedA5 =
    noteValue(notes, "dedicatedA5") === "TRUE"
    || noteValue(notes, "engine") === "mif-momentum"
    || (notes ?? "").includes("rocMethod=percent_change");
  const conflicting = noteValue(notes, "conflictingIndicators") === "TRUE";
  return {
    present: true,
    direction,
    phase,
    fabricated: false,
    confirmedEligible,
    dedicatedA5,
    conflicting,
  };
}

function hasDocumentedDisplacement(d: ReturnType<typeof parseDisplacement>): boolean {
  // Strict: confirmed dedicated directional displacement — not TR expansion alone.
  if (d.confirmed === true && d.dedicatedA6) return true;
  if (d.phase === "DISPLACEMENT_CONFIRMED" && d.dedicatedA6) return true;
  if (d.dedicatedNonStructural && d.confirmed === true) return true;
  return false;
}

function evaluateMomentumExpansion(context: MifOpportunityDetectionContext): {
  candidate: ReturnType<typeof buildOpportunityCandidate> | null;
  warnings?: string[];
  diagnostics?: string;
} {
  const warnings = collectOptionalMissingWarnings(context, [
    "me.momentum",
    "me.structure",
    "me.mtf",
    "me.candle",
  ]);
  const regime = resolveRegimeView(context);
  const mtf = resolveMtfView(context, ["me.mtf"]);

  if (regime.status === "BLOCKED" || regime.status === "INSUFFICIENT_DATA") {
    return {
      candidate: null,
      warnings,
      diagnostics: `regime status ${regime.status} blocks momentum-expansion evaluation`,
    };
  }

  // Data quality gate
  const qualityEv =
    findEvidenceById(context, "me.quality")
    ?? findEvidenceByFamily(context, "DATA_QUALITY");
  if (
    context.dataQualityStatus === "BLOCKED"
    || context.dataQualityStatus === "MISSING"
    || context.dataQualityStatus === "INVALID"
  ) {
    return {
      candidate: null,
      warnings,
      diagnostics: `dataQualityStatus=${context.dataQualityStatus} blocks evaluation`,
    };
  }
  if (qualityEv && (qualityEv.qualityStatus === "BLOCKED" || qualityEv.qualityStatus === "MISSING")) {
    return {
      candidate: null,
      warnings,
      diagnostics: "DATA_QUALITY evidence blocked or missing",
    };
  }
  if (qualityEv?.qualityStatus === "DEGRADED") {
    warnings.push("DATA_QUALITY DEGRADED — retained as warning");
  }

  // --- Required volatility (context only; never directional by itself) ---
  const volEv =
    findEvidenceById(context, "me.vol")
    ?? findEvidenceByFamily(context, "VOLATILITY");
  if (!isPresentUsable(volEv)) {
    return {
      candidate: null,
      warnings,
      diagnostics: "VOLATILITY evidence absent or unusable",
    };
  }
  if (volEv!.candleState === "STALE") {
    return {
      candidate: null,
      warnings: [...warnings, "volatility evidence STALE"],
      diagnostics: "stale volatility rejected",
    };
  }
  const vol = parseVolatility(volEv!.notes);
  if (vol.invalid) {
    return {
      candidate: null,
      warnings,
      diagnostics: "volatility evidence invalid",
    };
  }

  // --- Required displacement (directional expansion carrier) ---
  const displacementEv =
    findEvidenceById(context, "me.displacement")
    ?? findEvidenceByFamily(context, "PRICE_DISPLACEMENT");
  if (!isPresentUsable(displacementEv)) {
    // Volatility-only path: no BUY/SELL.
    return {
      candidate: null,
      warnings: [
        ...warnings,
        vol.expanding
          ? "volatility expansion without directional displacement — no candidate"
          : "PRICE_DISPLACEMENT absent",
      ],
      diagnostics: "volatility alone is not directional momentum expansion",
    };
  }
  if (displacementEv!.candleState === "STALE") {
    return {
      candidate: null,
      warnings: [...warnings, "displacement evidence STALE"],
      diagnostics: "stale displacement rejected",
    };
  }
  if (displacementEv!.qualityStatus === "INVALID" || displacementEv!.qualityStatus === "MISSING") {
    return {
      candidate: null,
      warnings,
      diagnostics: "displacement quality invalid/missing",
    };
  }

  const displacement = parseDisplacement(displacementEv!.notes);
  if (displacement.invalid) {
    return {
      candidate: null,
      warnings: [...warnings, "displacement invalid"],
      diagnostics: "invalid price displacement",
    };
  }
  // P06-F004 — regime proxy cannot strictly qualify.
  if (displacement.regimeProxy || !displacement.dedicatedA6) {
    return {
      candidate: null,
      warnings: [...warnings, "dedicated A6 mif-price-displacement required"],
      diagnostics: "regime proxy / non-dedicated displacement is not strict Momentum Expansion",
    };
  }

  // P06-F001 — generic candle-only (no dedicated confirmed non-structural) still rejected.
  // Dedicated confirmed non-structural A6 may proceed when A5 also qualifies.
  if (displacement.candleOnly && !displacement.dedicatedNonStructural) {
    return {
      candidate: null,
      warnings: [...warnings, "large candle alone is insufficient"],
      diagnostics: "candle-only expansion is not momentum expansion",
    };
  }

  // FORMING cannot confirm expansion.
  if (
    displacement.closeState === "FORMING"
    || displacementEv!.candleState === "FORMING"
  ) {
    return {
      candidate: null,
      warnings: [...warnings, "FORMING candle cannot confirm momentum expansion"],
      diagnostics: "FORMING displacement is not CLOSED confirmation",
    };
  }

  if (displacement.confirmed === false) {
    return {
      candidate: null,
      warnings: [...warnings, "A6 confirmed=false"],
      diagnostics: "unconfirmed displacement cannot qualify Momentum Expansion",
    };
  }

  // Direction required.
  const bullish =
    displacement.direction === "UP"
    || displacement.direction === "BUY"
    || displacement.direction === "BULLISH";
  const bearish =
    displacement.direction === "DOWN"
    || displacement.direction === "SELL"
    || displacement.direction === "BEARISH";
  if (!bullish && !bearish) {
    return {
      candidate: null,
      warnings,
      diagnostics: `displacement direction=${displacement.direction ?? "MISSING"} not established`,
    };
  }

  // Confirmed dedicated displacement required — TR expansion alone insufficient (P06-F020).
  const displacementOk = hasDocumentedDisplacement(displacement);
  if (!displacementOk) {
    return {
      candidate: null,
      warnings: [
        ...warnings,
        "dedicated confirmed directional displacement required (range expansion alone insufficient)",
      ],
      diagnostics: "A6 confirmed dedicated displacement not established",
    };
  }

  // Magnitude must be finite numeric body/ATR (not categorical NONE/INVALID).
  const magnitudeNum = displacement.magnitude != null ? Number(displacement.magnitude) : NaN;
  if (
    displacement.magnitude == null
    || displacement.magnitude === "MISSING"
    || displacement.magnitude === "INVALID"
    || displacement.magnitude === "NONE"
    || (Number.isFinite(magnitudeNum) && !(magnitudeNum > 0))
  ) {
    return {
      candidate: null,
      warnings: [...warnings, "displacement magnitude missing, invalid, or non-positive"],
      diagnostics: "cannot claim expansion without positive numeric body/ATR magnitude",
    };
  }

  // CLOSED confirmation required on displacement (or optional candle).
  const closedDisp =
    displacement.closeState === "CLOSED"
    || displacementEv!.candleState === "CLOSED";

  const candleEv =
    findEvidenceById(context, "me.candle")
    ?? findEvidenceByFamily(context, "CANDLE_CONFIRMATION");
  if (candleEv?.candleState === "FORMING" || noteValue(candleEv?.notes, "closeState") === "FORMING") {
    return {
      candidate: null,
      warnings: [...warnings, "FORMING confirmation candle rejected"],
      diagnostics: "FORMING candle cannot confirm momentum expansion",
    };
  }
  if (candleEv?.candleState === "STALE") {
    return {
      candidate: null,
      warnings: [...warnings, "confirmation candle STALE"],
      diagnostics: "stale candle rejected",
    };
  }
  if (candleEv && (candleEv.qualityStatus === "INVALID" || candleEv.qualityStatus === "MISSING")) {
    return {
      candidate: null,
      warnings,
      diagnostics: "confirmation candle invalid/missing",
    };
  }

  const closedCandle =
    isPresentUsable(candleEv)
    && (candleEv!.candleState === "CLOSED" || noteValue(candleEv!.notes, "closeState") === "CLOSED");

  if (!closedDisp && !closedCandle) {
    return {
      candidate: null,
      warnings: [...warnings, "CLOSED candle confirmation required for expansion"],
      diagnostics: "CLOSED expansion confirmation not satisfied",
    };
  }

  // Strict dedicated A5 required (P06-F001/F021 contract).
  const momentumEv =
    findEvidenceById(context, "me.momentum")
    ?? findEvidenceByFamily(context, "MOMENTUM");
  if (!isPresentUsable(momentumEv)) {
    return {
      candidate: null,
      warnings: [...warnings, "dedicated A5 MOMENTUM evidence required"],
      diagnostics: "missing dedicated mif-momentum assessment — no strict Momentum Expansion",
    };
  }
  const mom = parseDedicatedMomentum(momentumEv!.notes);
  if (mom.fabricated) {
    return {
      candidate: null,
      warnings: [...warnings, "fabricated MOMENTUM notes rejected"],
      diagnostics: "fabricated MOMENTUM evidence rejected",
    };
  }
  if (!mom.dedicatedA5) {
    return {
      candidate: null,
      warnings: [...warnings, "dedicated A5 producer identity required"],
      diagnostics: "MOMENTUM evidence lacks dedicated A5 provenance",
    };
  }
  if (mom.confirmedEligible === false) {
    return {
      candidate: null,
      warnings: [...warnings, "A5 confirmedEligible=false"],
      diagnostics: "A5 not confirmed-eligible under quality allow-list",
    };
  }
  if (mom.phase !== "MOMENTUM_EXPANDING") {
    return {
      candidate: null,
      warnings: [...warnings, `A5 phase=${mom.phase} — not EXPANDING`],
      diagnostics: `A5 phase=${mom.phase} rejects fresh Momentum Expansion`,
    };
  }
  if (mom.conflicting || mom.phase === "MOMENTUM_CONFLICTING") {
    return {
      candidate: null,
      warnings: [...warnings, "A5 conflicting indicators"],
      diagnostics: "conflicting A5 indicators withhold Momentum Expansion",
    };
  }
  if (
    mom.direction
    && ((bullish && (mom.direction === "DOWN" || mom.direction === "SELL" || mom.direction === "BEARISH"))
      || (bearish && (mom.direction === "UP" || mom.direction === "BUY" || mom.direction === "BULLISH")))
  ) {
    return {
      candidate: null,
      warnings: [...warnings, "A5/A6 opposing direction"],
      diagnostics: "opposing dedicated A5 and A6 directions withhold qualification",
    };
  }
  if (
    mom.direction
    && ((bullish && mom.direction !== "UP" && mom.direction !== "BUY" && mom.direction !== "BULLISH")
      || (bearish && mom.direction !== "DOWN" && mom.direction !== "SELL" && mom.direction !== "BEARISH"))
  ) {
    return {
      candidate: null,
      warnings: [...warnings, "A5 direction incoherent with A6"],
      diagnostics: "A5 direction does not support A6 displacement side",
    };
  }

  // Volatility-only directional=false cannot substitute for A5 expansion.
  if (vol.directional === false && mom.phase !== "MOMENTUM_EXPANDING") {
    return {
      candidate: null,
      warnings: [...warnings, "non-directional volatility without A5 expansion"],
      diagnostics: "volatility expansion without directional momentum rejected",
    };
  }

  // Regime compatibility (strategy: TRENDING / BREAKOUT / TRANSITION; reject RANGING/UNSTABLE/UNKNOWN).
  if (regime.structure === "RANGING") {
    return {
      candidate: null,
      warnings: [...warnings, "RANGING regime — expansion inside range is not a momentum-expansion opportunity"],
      diagnostics: "RANGING structure rejects MOMENTUM_EXPANSION candidate",
    };
  }
  if (regime.structure === "UNSTABLE" || regime.structure === "UNKNOWN") {
    return {
      candidate: null,
      warnings: [...warnings, `regime structure=${regime.structure} unsupported for expansion`],
      diagnostics: `structure=${regime.structure} blocks momentum expansion`,
    };
  }
  if (
    regime.structure !== "TRENDING"
    && regime.structure !== "BREAKOUT"
    && regime.structure !== "TRANSITION"
  ) {
    return {
      candidate: null,
      warnings,
      diagnostics: `regime structure=${regime.structure} not compatible`,
    };
  }
  if (regime.direction !== "UP" && regime.direction !== "DOWN" && regime.direction !== "UNKNOWN") {
    // NEUTRAL: soft-block unless displacement direction is clear (already is).
    if (regime.direction === "NEUTRAL") {
      warnings.push("regime direction NEUTRAL — expansion relies on displacement direction");
    }
  }

  // Directional coherence with regime when regime is directional.
  let direction: MifOpportunityDirection = bullish ? "BUY" : "SELL";
  if (
    (direction === "BUY" && regime.direction === "DOWN")
    || (direction === "SELL" && regime.direction === "UP")
  ) {
    warnings.push("regime direction conflicts with expansion side");
  }

  // Instrument / timeframe mismatch via optional structure notes.
  const structureEv =
    findEvidenceById(context, "me.structure")
    ?? findEvidenceByFamily(context, "MARKET_STRUCTURE");
  if (isPresentUsable(structureEv)) {
    const sym = noteValue(structureEv!.notes, "symbol") ?? noteValue(structureEv!.notes, "instrument");
    if (sym && context.providerSymbol && sym !== context.providerSymbol.toUpperCase()) {
      return {
        candidate: null,
        warnings: [...warnings, "instrument mismatch"],
        diagnostics: `structure symbol=${sym} != providerSymbol=${context.providerSymbol}`,
      };
    }
    const tf = noteValue(structureEv!.notes, "timeframe") ?? noteValue(structureEv!.notes, "tf");
    if (
      tf
      && displacementEv!.timeframe
      && tf !== displacementEv!.timeframe.toUpperCase()
    ) {
      return {
        candidate: null,
        warnings: [...warnings, "timeframe mismatch"],
        diagnostics: `structure tf=${tf} != displacement tf=${displacementEv!.timeframe}`,
      };
    }
  }

  // MTF conflicts — preserve, do not erase.
  const mtfEv =
    findEvidenceById(context, "me.mtf")
    ?? findEvidenceByFamily(context, "MULTI_TIMEFRAME_RELATIONSHIP");
  const conflictingEvidenceIds: string[] = [];
  const mtfNeedsConfirmation =
    mtf.hasConflict
    || mtf.relation === "CONFLICT"
    || mtf.relation === "POTENTIAL_REVERSAL"
    || mtf.relation === "PARTIAL_ALIGNMENT"
    || mtf.relation === "TRANSITION";
  if (mtfNeedsConfirmation) {
    if (mtfEv) conflictingEvidenceIds.push(mtfEv.evidenceId);
    warnings.push(`MTF relation=${mtf.relation} retained (not erased)`);
  }
  const htfConflict =
    (direction === "BUY" && mtf.higherDirection === "DOWN")
    || (direction === "SELL" && mtf.higherDirection === "UP");
  if (htfConflict) {
    if (mtfEv && !conflictingEvidenceIds.includes(mtfEv.evidenceId)) {
      conflictingEvidenceIds.push(mtfEv.evidenceId);
    }
    warnings.push("higher-timeframe direction conflicts with expansion side");
  }

  const regimeConflict =
    (direction === "BUY" && regime.direction === "DOWN")
    || (direction === "SELL" && regime.direction === "UP");
  if (regimeConflict) {
    const regimeEv = findEvidenceById(context, "me.regime");
    if (regimeEv && !conflictingEvidenceIds.includes(regimeEv.evidenceId)) {
      conflictingEvidenceIds.push(regimeEv.evidenceId);
    }
  }

  // BREAKOUT regime: allow with independent expansion evidence already required;
  // do not claim breakout duplication — mark NEEDS_CONFIRMATION when breakout-confirmed.
  const breakoutConfirmed =
    regime.structure === "BREAKOUT"
    || context.regime?.breakoutEvidence?.state === "CONFIRMED";
  if (breakoutConfirmed) {
    warnings.push(
      "BREAKOUT regime present — momentum expansion retained independently; not a duplicate breakout claim",
    );
  }

  const transitionOrSoft =
    regime.structure === "TRANSITION"
    || mtfNeedsConfirmation
    || htfConflict
    || regimeConflict
    || breakoutConfirmed
    || !closedCandle;

  const status = transitionOrSoft ? "NEEDS_CONFIRMATION" : "DETECTED";

  const supporting = [
    "me.displacement",
    "me.momentum",
    "me.vol",
    "me.regime",
    "me.quality",
  ].filter((id) => isPresentUsable(findEvidenceById(context, id)));
  for (const e of [
    displacementEv,
    volEv,
    qualityEv,
    candleEv,
    structureEv,
    mtfEv,
    findEvidenceById(context, "me.regime"),
    momentumEv,
  ]) {
    if (e && isPresentUsable(e) && !supporting.includes(e.evidenceId)) {
      supporting.push(e.evidenceId);
    }
  }

  const thesis =
    direction === "BUY"
      ? "Potential bullish momentum expansion with dedicated A5+A6 evidence"
      : "Potential bearish momentum expansion with dedicated A5+A6 evidence";
  const rationale = [
    `A6 kind/phase=${displacement.phase} direction=${displacement.direction} confirmed=${displacement.confirmed} magnitude=${displacement.magnitude} dedicatedA6=${displacement.dedicatedA6}.`,
    `A5 phase=${mom.phase} direction=${mom.direction} confirmedEligible=${mom.confirmedEligible}.`,
    `Volatility state=${vol.state} expanding=${vol.expanding} (context only — not directional alone).`,
    `Regime structure=${regime.structure} direction=${regime.direction} volatility=${regime.volatility}.`,
    mtf.source !== "absent" ? `MTF relation=${mtf.relation}.` : "MTF optional evidence not supplied.",
    "Strict qualification uses dedicated A5 EXPANDING + dedicated A6 confirmed displacement. Generic candle-only / regime proxy rejected. Not a win probability.",
  ].join(" ");

  const candidate = buildOpportunityCandidate({
    context,
    strategyId: STRATEGY_ID,
    detectorId: MIF_MOMENTUM_EXPANSION_DETECTOR_ID,
    detectorVersion: MIF_MOMENTUM_EXPANSION_DETECTOR_VERSION,
    strategyDefinitionVersion: STRATEGY_DEFINITION_VERSION,
    policyVersion: MIF_OPPORTUNITY_DETECTION_POLICY_VERSION,
    direction,
    status,
    thesis,
    rationale,
    supportingEvidenceIds: supporting,
    conflictingEvidenceIds,
    requiredConfirmations: ["me.atr_displace"],
    invalidationConditions: ["me.exhaustion"],
    knownLimitations: [
      "Requires dedicated A5 EXPANDING and dedicated A6 confirmed directional displacement.",
      "Does not invent HFM tick volume as global FX volume.",
      "Does not treat expansion magnitude as trade success probability.",
      "Analytical candidate only — not executable.",
    ],
    timeframeRoles: ["OPPORTUNITY_FORMATION", "PRIMARY_DIRECTION"],
    quality: null,
    regimeAssessmentId: regime.assessmentId,
    mtfAssessmentId: mtf.assessmentId,
  });

  return {
    candidate,
    warnings,
    diagnostics:
      `momentum-expansion candidate direction=${direction} status=${status} a5=${mom.phase} a6=${displacement.phase}`,
  };
}

export const mifMomentumExpansionDetector: MifOpportunityDetector = {
  detectorId: MIF_MOMENTUM_EXPANSION_DETECTOR_ID,
  strategyId: STRATEGY_ID,
  detectorVersion: MIF_MOMENTUM_EXPANSION_DETECTOR_VERSION,
  policyVersion: MIF_OPPORTUNITY_DETECTION_POLICY_VERSION,
  availabilityStatus: "ACTIVE",
  supportedTimeframeRoles: [
    "PRIMARY_DIRECTION",
    "INTERMEDIATE_STRUCTURE",
    "SETUP_DEVELOPMENT",
    "OPPORTUNITY_FORMATION",
    "LOWER_TIMEFRAME_CONFIRMATION",
  ],
  supportedSymbols: null,
  notes:
    "Phase 6 Step 6.2 — strict Momentum Expansion via dedicated A5+A6; CLOSED confirmation; regime proxy and generic candle-only rejected.",
  placesOrders: false,
  mutatesBroker: false,
  acceptsForExecution: false,
  doesNotApproveAiReasoning: true,
  evaluate: evaluateMomentumExpansion,
};
