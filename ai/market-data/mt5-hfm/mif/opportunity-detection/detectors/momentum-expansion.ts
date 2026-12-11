/**
 * Phase 5D Step 10 / Phase 6 Step 6.2 — Momentum Expansion Opportunity Detector.
 * Strict production requires dedicated A5 (mif-momentum) EXPANDING + dedicated A6
 * (mif-price-displacement) confirmed directional displacement with coherent direction.
 * Volatility-only / generic candle-only / regime proxy never create strict candidates.
 */
import { MIF_MOMENTUM_ENGINE_ID } from "../../analysis/momentum/contracts.js";
import { MIF_PRICE_DISPLACEMENT_ENGINE_ID } from "../../analysis/price-displacement/contracts.js";
import { MIF_OPPORTUNITY_DETECTION_POLICY_VERSION } from "../contracts.js";
import { buildOpportunityCandidate } from "../build-candidate.js";
import type {
  MifDetectionEvidenceRef,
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

function measValue(
  ev: MifDetectionEvidenceRef | null | undefined,
  id: string,
): string | number | boolean | null {
  const m = ev?.measurements?.find((x) => x.id === id || x.name === id);
  if (!m) return null;
  const v = m.value;
  if (v == null) return null;
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") return v;
  return null;
}

function parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim() && raw !== "null" && raw !== "NONE") {
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseDisplacement(ev: MifDetectionEvidenceRef): {
  direction: string | null;
  phase: ExpansionPhase;
  atrExpand: boolean | null;
  expand: boolean | null;
  magnitude: number | null;
  magnitudeUnit: string | null;
  closeState: string | null;
  candleOnly: boolean;
  dedicatedA6: boolean;
  dedicatedNonStructural: boolean;
  confirmed: boolean | null;
  confirmedEligible: boolean | null;
  kind: string | null;
  tipOpenTimeSec: number | null;
  observationRevision: string | null;
  regimeProxy: boolean;
  invalid: boolean;
  producerOk: boolean;
} {
  const notes = ev.notes;
  const direction =
    (measValue(ev, "direction") as string | null)
    ?? noteValue(notes, "direction")
    ?? noteValue(notes, "impulseDirection")
    ?? noteValue(notes, "side");
  const phaseRaw =
    (measValue(ev, "phase") as string | null)
    ?? noteValue(notes, "phase")
    ?? noteValue(notes, "expansionPhase")
    ?? noteValue(notes, "state");
  const phase = mapPhase(phaseRaw);
  const kind =
    (measValue(ev, "displacementKind") as string | null)
    ?? noteValue(notes, "kind")
    ?? null;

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
    parseFiniteNumber(measValue(ev, "bodyAtr"))
    ?? parseFiniteNumber(noteValue(notes, "magnitude"))
    ?? parseFiniteNumber(noteValue(notes, "bodyAtr"));
  // noteValue uppercases — normalize unit token.
  const magnitudeUnitRaw =
    (measValue(ev, "magnitudeUnit") as string | null)
    ?? noteValue(notes, "magnitudeUnit")
    ?? (measValue(ev, "bodyAtr") != null ? "body_atr" : null);
  const magnitudeUnit =
    magnitudeUnitRaw == null
      ? null
      : String(magnitudeUnitRaw).toLowerCase() === "body_atr"
        ? "body_atr"
        : String(magnitudeUnitRaw).toLowerCase();

  const closeState =
    (measValue(ev, "candleState") as string | null)
    ?? noteValue(notes, "closeState")
    ?? ev.candleState;
  const candleOnly =
    noteValue(notes, "candleOnly") === "TRUE"
    || noteValue(notes, "largeCandleOnly") === "TRUE";
  // Strict dedicated A6 — positive producer identity only (no free-form engine note inference).
  const dedicatedA6 =
    ev.sourceEngine === MIF_PRICE_DISPLACEMENT_ENGINE_ID
    && noteValue(notes, "dedicatedA6") === "TRUE"
    && typeof ev.sourceAssessmentId === "string"
    && ev.sourceAssessmentId.length > 0
    && typeof ev.sourceInputIdentity === "string"
    && ev.sourceInputIdentity.length > 0;
  const dedicatedNonStructural = noteValue(notes, "dedicatedNonStructural") === "TRUE";
  const confirmedRaw =
    measValue(ev, "confirmed") != null
      ? String(measValue(ev, "confirmed")).toUpperCase()
      : noteValue(notes, "confirmed");
  const confirmed =
    confirmedRaw === "TRUE" || confirmedRaw === "true"
      ? true
      : confirmedRaw === "FALSE" || confirmedRaw === "false"
        ? false
        : null;
  const confirmedEligibleRaw =
    measValue(ev, "confirmedEligible") != null
      ? String(measValue(ev, "confirmedEligible")).toUpperCase()
      : noteValue(notes, "confirmedEligible");
  const confirmedEligible =
    confirmedEligibleRaw === "TRUE" || confirmedEligibleRaw === "true"
      ? true
      : confirmedEligibleRaw === "FALSE" || confirmedEligibleRaw === "false"
        ? false
        : null;
  const regimeProxy =
    (notes ?? "").includes("PARTIAL from regime")
    || noteValue(notes, "PARTIAL") === "TRUE"
    || (ev.sourceEngine != null && ev.sourceEngine !== MIF_PRICE_DISPLACEMENT_ENGINE_ID);
  const quality = noteValue(notes, "quality") ?? ev.qualityStatus ?? "VALID";
  const invalid =
    quality === "INVALID"
    || quality === "MISSING"
    || noteValue(notes, "invalid") === "TRUE";
  const tipOpenTimeSec =
    parseFiniteNumber(measValue(ev, "tipOpenTimeSec"))
    ?? parseFiniteNumber(noteValue(notes, "openTimeSec"));
  // Prefer structured measurement — notes are uppercased and must not author revision identity.
  const rawRevision = measValue(ev, "observationRevisionKey");
  const observationRevision =
    typeof rawRevision === "string"
    && rawRevision.length > 0
    && !rawRevision.startsWith("tipOpen:")
    && !/^TIPOPEN:/i.test(rawRevision)
      ? rawRevision
      : null;

  const contractId =
    (typeof measValue(ev, "contractId") === "string" ? (measValue(ev, "contractId") as string) : null)
    ?? ev.sourceContractId
    ?? null;
  const contractVersion =
    (typeof measValue(ev, "contractVersion") === "string"
      ? (measValue(ev, "contractVersion") as string)
      : null)
    ?? ev.sourceContractVersion
    ?? null;
  const contractOk =
    contractId === "kwizera.mif.price-displacement.v1"
    && typeof contractVersion === "string"
    && contractVersion.length > 0;
  const producerOk = dedicatedA6 && contractOk && observationRevision != null;

  return {
    direction,
    phase,
    atrExpand,
    expand,
    magnitude,
    magnitudeUnit,
    closeState,
    candleOnly,
    dedicatedA6,
    dedicatedNonStructural,
    confirmed,
    confirmedEligible,
    kind,
    tipOpenTimeSec,
    observationRevision,
    regimeProxy,
    invalid,
    producerOk,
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

function parseDedicatedMomentum(ev: MifDetectionEvidenceRef): {
  present: boolean;
  direction: string | null;
  phase: ExpansionPhase;
  fabricated: boolean;
  confirmedEligible: boolean | null;
  dedicatedA5: boolean;
  conflicting: boolean;
  tipOpenTimeSec: number | null;
  observationRevision: string | null;
  producerOk: boolean;
} {
  const notes = ev.notes;
  if (!notes && !ev.sourceEngine) {
    return {
      present: false,
      direction: null,
      phase: "INSUFFICIENT_EVIDENCE",
      fabricated: false,
      confirmedEligible: null,
      dedicatedA5: false,
      conflicting: false,
      tipOpenTimeSec: null,
      observationRevision: null,
      producerOk: false,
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
      tipOpenTimeSec: null,
      observationRevision: null,
      producerOk: false,
    };
  }
  const direction =
    (measValue(ev, "direction") as string | null) ?? noteValue(notes, "direction");
  const phase = mapPhase(
    (measValue(ev, "phase") as string | null)
      ?? noteValue(notes, "phase")
      ?? noteValue(notes, "momentumPhase")
      ?? noteValue(notes, "state"),
  );
  const confirmedEligibleRaw =
    measValue(ev, "confirmedEligible") != null
      ? String(measValue(ev, "confirmedEligible")).toUpperCase()
      : noteValue(notes, "confirmedEligible");
  const confirmedEligible =
    confirmedEligibleRaw === "TRUE" || confirmedEligibleRaw === "true"
      ? true
      : confirmedEligibleRaw === "FALSE" || confirmedEligibleRaw === "false"
        ? false
        : null;
  // Strict dedicated A5 — positive producer identity only (no rocMethod free-form inference).
  const dedicatedA5 =
    ev.sourceEngine === MIF_MOMENTUM_ENGINE_ID
    && noteValue(notes, "dedicatedA5") === "TRUE"
    && typeof ev.sourceAssessmentId === "string"
    && ev.sourceAssessmentId.length > 0
    && typeof ev.sourceInputIdentity === "string"
    && ev.sourceInputIdentity.length > 0;
  const conflicting =
    noteValue(notes, "conflictingIndicators") === "TRUE"
    || measValue(ev, "conflictingIndicators") === true
    || String(measValue(ev, "conflictingIndicators")).toUpperCase() === "TRUE";
  const tipOpenTimeSec =
    parseFiniteNumber(measValue(ev, "tipOpenTimeSec"))
    ?? parseFiniteNumber(noteValue(notes, "tipOpenTimeSec"));
  const rawRevision = measValue(ev, "observationRevisionKey");
  const observationRevision =
    typeof rawRevision === "string"
    && rawRevision.length > 0
    && !rawRevision.startsWith("tipOpen:")
    && !/^TIPOPEN:/i.test(rawRevision)
      ? rawRevision
      : null;
  const contractId =
    (typeof measValue(ev, "contractId") === "string" ? (measValue(ev, "contractId") as string) : null)
    ?? ev.sourceContractId
    ?? null;
  const contractVersion =
    (typeof measValue(ev, "contractVersion") === "string"
      ? (measValue(ev, "contractVersion") as string)
      : null)
    ?? ev.sourceContractVersion
    ?? null;
  const contractOk =
    contractId === "kwizera.mif.momentum.v1"
    && typeof contractVersion === "string"
    && contractVersion.length > 0;
  const producerOk = dedicatedA5 && contractOk && observationRevision != null;
  return {
    present: true,
    direction,
    phase,
    fabricated: false,
    confirmedEligible,
    dedicatedA5,
    conflicting,
    tipOpenTimeSec,
    observationRevision,
    producerOk,
  };
}

function hasDocumentedDisplacement(d: ReturnType<typeof parseDisplacement>): boolean {
  // Strict: confirmed dedicated directional displacement — not TR expansion alone / phase label.
  if (d.kind === "NO_DISPLACEMENT") return false;
  if (d.confirmed === true && d.confirmedEligible === true && d.dedicatedA6 && d.producerOk) {
    return true;
  }
  if (
    d.dedicatedNonStructural
    && d.confirmed === true
    && d.confirmedEligible === true
    && d.dedicatedA6
    && d.producerOk
  ) {
    return true;
  }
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

  const displacement = parseDisplacement(displacementEv!);
  if (displacement.invalid) {
    return {
      candidate: null,
      warnings: [...warnings, "displacement invalid"],
      diagnostics: "invalid price displacement",
    };
  }
  // P06-F004 — regime proxy cannot strictly qualify.
  if (displacement.regimeProxy || !displacement.dedicatedA6 || !displacement.producerOk) {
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

  if (displacement.confirmed !== true) {
    return {
      candidate: null,
      warnings: [...warnings, "A6 confirmed must be positively true"],
      diagnostics: "unconfirmed displacement cannot qualify Momentum Expansion",
    };
  }
  if (displacement.confirmedEligible !== true) {
    return {
      candidate: null,
      warnings: [...warnings, "A6 confirmedEligible must be positively true"],
      diagnostics: "A6 not confirmed-eligible under strict admission/quality",
    };
  }
  if (
    displacement.kind === "NO_DISPLACEMENT"
    || displacement.kind === "FORMING"
    || displacement.kind === "INVALID"
    || displacement.kind === "INSUFFICIENT_DATA"
  ) {
    return {
      candidate: null,
      warnings: [...warnings, `A6 kind=${displacement.kind} cannot qualify`],
      diagnostics: "NO_DISPLACEMENT / ineligible kind cannot qualify Momentum Expansion",
    };
  }

  // Direction required — positive UP/DOWN only.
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
  if (
    (bullish && displacement.kind != null && displacement.kind !== "BULLISH_DISPLACEMENT")
    || (bearish && displacement.kind != null && displacement.kind !== "BEARISH_DISPLACEMENT")
  ) {
    return {
      candidate: null,
      warnings: [...warnings, "A6 kind/direction incoherent"],
      diagnostics: `kind=${displacement.kind} incoherent with direction=${displacement.direction}`,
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

  // Magnitude must be finite positive body/ATR (reject NaN/Infinity/zero/negative/categorical).
  if (
    displacement.magnitude == null
    || !Number.isFinite(displacement.magnitude)
    || !(displacement.magnitude > 0)
    || displacement.magnitudeUnit !== "body_atr"
  ) {
    return {
      candidate: null,
      warnings: [...warnings, "displacement magnitude missing, non-finite, or non-positive body_atr"],
      diagnostics: "cannot claim expansion without positive finite body/ATR magnitude",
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
  const mom = parseDedicatedMomentum(momentumEv!);
  if (mom.fabricated) {
    return {
      candidate: null,
      warnings: [...warnings, "fabricated MOMENTUM notes rejected"],
      diagnostics: "fabricated MOMENTUM evidence rejected",
    };
  }
  if (!mom.dedicatedA5 || !mom.producerOk) {
    return {
      candidate: null,
      warnings: [...warnings, "dedicated A5 producer identity required"],
      diagnostics: "MOMENTUM evidence lacks dedicated A5 provenance",
    };
  }
  if (mom.confirmedEligible !== true) {
    return {
      candidate: null,
      warnings: [...warnings, "A5 confirmedEligible must be positively true"],
      diagnostics: "A5 not confirmed-eligible under quality allow-list / strict admission",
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
  // Positive A5 direction required (missing direction cannot bypass).
  const momBull =
    mom.direction === "UP" || mom.direction === "BUY" || mom.direction === "BULLISH";
  const momBear =
    mom.direction === "DOWN" || mom.direction === "SELL" || mom.direction === "BEARISH";
  if (!momBull && !momBear) {
    return {
      candidate: null,
      warnings: [...warnings, "A5 direction missing"],
      diagnostics: "A5 direction must be explicitly UP or DOWN for strict qualification",
    };
  }
  if ((bullish && momBear) || (bearish && momBull)) {
    return {
      candidate: null,
      warnings: [...warnings, "A5/A6 opposing direction"],
      diagnostics: "opposing dedicated A5 and A6 directions withhold qualification",
    };
  }
  if ((bullish && !momBull) || (bearish && !momBear)) {
    return {
      candidate: null,
      warnings: [...warnings, "A5 direction incoherent with A6"],
      diagnostics: "A5 direction does not support A6 displacement side",
    };
  }
  // Exact observation continuity between A5 and A6 — revisions required, not optional.
  if (
    typeof mom.observationRevision !== "string"
    || !mom.observationRevision.length
    || typeof displacement.observationRevision !== "string"
    || !displacement.observationRevision.length
  ) {
    return {
      candidate: null,
      warnings: [...warnings, "A5/A6 observation revision missing"],
      diagnostics: "strict B9 requires exact A5 and A6 observation revision identities",
    };
  }
  if (mom.observationRevision !== displacement.observationRevision) {
    return {
      candidate: null,
      warnings: [...warnings, "A5/A6 observation revision mismatch"],
      diagnostics: "A5 and A6 observation revisions are not continuous",
    };
  }
  if (
    mom.tipOpenTimeSec != null
    && displacement.tipOpenTimeSec != null
    && mom.tipOpenTimeSec !== displacement.tipOpenTimeSec
  ) {
    return {
      candidate: null,
      warnings: [...warnings, "A5/A6 observation openTime mismatch"],
      diagnostics: "A5 and A6 tip observation identities are not continuous",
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
