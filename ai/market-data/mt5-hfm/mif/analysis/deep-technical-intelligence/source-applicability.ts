/**
 * Phase 13 — source-specific DTI applicability.
 * Object presence is not verification. Missing authority fails closed.
 */
import { applicableFibAs } from "../fibonacci/authority.js";
import { verifiedHarmonicProof } from "../harmonics/authority.js";
import { evaluateHarmonicConsumerApplicability, type MifHarmonicConsumerApplicability } from "../harmonics/consumer-applicability.js";
import { parseConsumerAsOfSec } from "../numerical-admission.js";
import { verifiedPatternAuthority } from "../patterns/authority.js";
import { verifyUnifiedAssessment } from "../unified/typed-unified-evidence.js";
import { currentPressureVote } from "../buyer-seller-pressure/current-authority.js";
import {
  MIF_BUYER_SELLER_PRESSURE_CONTRACT_ID,
  MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION,
  MIF_BUYER_SELLER_PRESSURE_ENGINE_ID,
  MIF_BUYER_SELLER_PRESSURE_ENGINE_VERSION,
} from "../buyer-seller-pressure/contracts.js";
import {
  MIF_MARKET_STRUCTURE_CONTRACT_ID,
  MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
  MIF_MARKET_STRUCTURE_ENGINE_ID,
  MIF_MARKET_STRUCTURE_ENGINE_VERSION,
} from "../market-structure/contracts.js";
import {
  MIF_MOMENTUM_CONTRACT_ID,
  MIF_MOMENTUM_CONTRACT_VERSION,
  MIF_MOMENTUM_ENGINE_ID,
  MIF_MOMENTUM_ENGINE_VERSION,
} from "../momentum/contracts.js";
import {
  MIF_MARKET_REGIME_CONTRACT_ID,
  MIF_MARKET_REGIME_CONTRACT_VERSION,
  MIF_MARKET_REGIME_ENGINE_ID,
  MIF_MARKET_REGIME_ENGINE_VERSION,
} from "../regime/contracts.js";
import { createHash } from "node:crypto";
import { stableSerialize } from "../../quality/stable-identity.js";
import type { HfmCapabilityStatus, HfmDeepTechnicalTimeframeBundle } from "./types.js";

/** Bind material revision, availability, and OHLC without rewriting upstream identities. */
export function sourceObservationDigest(candles: readonly unknown[] | null | undefined): string | null {
  if (!candles?.length) return null;
  const rows = candles.map((raw) => {
    const candle = raw as Record<string, unknown>;
    return {
      openTimeSec: candle.openTimeSec ?? candle.time ?? null,
      closeTimeSec: candle.closeTimeSec ?? null,
      open: candle.open ?? null,
      high: candle.high ?? null,
      low: candle.low ?? null,
      close: candle.close ?? null,
      candleState: candle.candleState ?? null,
      availableAt: candle.availableAt ?? null,
      availableAtUtcSec: candle.availableAtUtcSec ?? null,
      availabilityStatus: candle.availabilityStatus ?? null,
      materialRevisionId: candle.materialRevisionId ?? null,
      materialRevisionAvailableAtUtcSec: candle.materialRevisionAvailableAtUtcSec ?? null,
      revisionAvailabilityAuthority: candle.revisionAvailabilityAuthority ?? null,
      sourceDigest: candle.sourceDigest ?? null,
    };
  });
  return createHash("sha256").update(stableSerialize(rows)).digest("hex");
}

interface ExpectedSourceContract {
  contractId: string;
  contractVersion: string;
  engineId: string;
  engineVersion: string;
}

export type DtiEvaluationScope = "LIVE" | "HISTORICAL_AS_OF";

export interface DtiSourceDecision {
  capability: HfmCapabilityStatus;
  applicable: boolean;
  eligible: boolean;
  reasons: string[];
}

const USABLE = new Set(["VALID", "WARNING"]);

function text(value: unknown): string {
  return String(value ?? "").trim().toUpperCase();
}

function bound(
  assessment: {
    providerId?: string;
    providerSymbol?: string;
    timeframe?: string;
    assessmentId?: string;
    status?: string;
    contractId?: string;
    contractVersion?: string;
    engineId?: string;
    engineVersion?: string;
  } | null | undefined,
  symbol: string,
  timeframe: string,
  expected?: ExpectedSourceContract,
): string[] {
  const reasons: string[] = [];
  if (assessment == null) return ["MISSING"];
  if (typeof assessment !== "object") return ["MALFORMED"];
  if (!assessment.assessmentId) reasons.push("MISSING_SOURCE_IDENTITY");
  if (assessment.providerId && assessment.providerId !== "HFM_MT5") reasons.push("WRONG_PROVIDER");
  if (!assessment.providerId) reasons.push("MISSING_PROVIDER");
  if (text(assessment.providerSymbol) !== text(symbol)) reasons.push("WRONG_SYMBOL");
  if (text(assessment.timeframe) !== text(timeframe)) reasons.push("WRONG_TIMEFRAME");
  if (expected) {
    if (!assessment.contractId || !assessment.contractVersion || !assessment.engineId || !assessment.engineVersion) {
      reasons.push("MISSING_CONTRACT_IDENTITY");
    } else if (
      assessment.contractId !== expected.contractId
      || assessment.contractVersion !== expected.contractVersion
      || assessment.engineId !== expected.engineId
      || assessment.engineVersion !== expected.engineVersion
    ) {
      reasons.push("INCOMPATIBLE_CONTRACT");
    }
  }
  const status = text(assessment.status);
  if (status === "BLOCKED") reasons.push("BLOCKED");
  else if (status === "INSUFFICIENT_DATA") reasons.push("INSUFFICIENT_DATA");
  else if (status === "DEGRADED") reasons.push("DEGRADED");
  else if (!USABLE.has(status)) reasons.push("STATUS_NOT_APPLICABLE");
  return reasons;
}

function qualityBind(
  bundle: HfmDeepTechnicalTimeframeBundle,
  qualityRef: { inputIdentity?: string | null } | null | undefined,
  symbol: string,
): string[] {
  const reasons: string[] = [];
  const integrity = bundle.integrity;
  if (!integrity) return ["MISSING_QUALITY_IDENTITY"];
  if (integrity.providerId && integrity.providerId !== "HFM_MT5") reasons.push("WRONG_PROVIDER");
  if (text(integrity.providerSymbol) !== text(symbol)) reasons.push("WRONG_QUALITY");
  if (text(integrity.timeframe) !== text(bundle.timeframe)) reasons.push("WRONG_QUALITY");
  if (!integrity.inputIdentity) reasons.push("MISSING_QUALITY_IDENTITY");
  const status = text(integrity.status);
  if (status === "BLOCKED") reasons.push("QUALITY_BLOCKED");
  else if (status !== "VALID" && status !== "WARNING") reasons.push("QUALITY_NOT_APPLICABLE");
  if (!qualityRef?.inputIdentity) reasons.push("MISSING_QUALITY_IDENTITY");
  else if (integrity.inputIdentity && qualityRef.inputIdentity !== integrity.inputIdentity) reasons.push("WRONG_QUALITY");
  if (bundle.tipCandleState === "STALE") reasons.push("STALE");
  return reasons;
}

function decide(reasons: string[], eligible: boolean): DtiSourceDecision {
  if (reasons.includes("MISSING")) {
    return { capability: "INSUFFICIENT_DATA", applicable: false, eligible: false, reasons };
  }
  if (reasons.includes("BLOCKED") || reasons.includes("QUALITY_BLOCKED")) {
    return { capability: "BLOCKED", applicable: false, eligible: false, reasons };
  }
  if (
    reasons.includes("INSUFFICIENT_DATA")
    || reasons.includes("MISSING_GRAPH")
    || reasons.includes("MISSING_SOURCE_IDENTITY")
    || reasons.includes("MISSING_QUALITY_IDENTITY")
    || reasons.includes("MISSING_CONTRACT_IDENTITY")
  ) {
    return { capability: "INSUFFICIENT_DATA", applicable: false, eligible: false, reasons };
  }
  if (reasons.length) {
    return { capability: "UNAVAILABLE", applicable: false, eligible: false, reasons };
  }
  return {
    capability: eligible ? "REUSED_AND_VERIFIED" : "INSUFFICIENT_DATA",
    applicable: true,
    eligible,
    reasons: eligible ? [] : ["NOT_DIRECTIONALLY_ELIGIBLE"],
  };
}

export function structureApplicability(
  bundle: HfmDeepTechnicalTimeframeBundle,
  symbol: string,
): DtiSourceDecision {
  const reasons = bound(bundle.marketStructure, symbol, bundle.timeframe, {
    contractId: MIF_MARKET_STRUCTURE_CONTRACT_ID,
    contractVersion: MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
    engineId: MIF_MARKET_STRUCTURE_ENGINE_ID,
    engineVersion: MIF_MARKET_STRUCTURE_ENGINE_VERSION,
  });
  reasons.push(...qualityBind(bundle, bundle.marketStructure?.qualityRef, symbol));
  if (!bundle.marketStructure?.inputIdentity) reasons.push("MISSING_SOURCE_IDENTITY");
  if (!bundle.marketStructure?.canonicalSwingGraph?.graphIdentity) {
    reasons.push("MISSING_GRAPH");
  }
  return decide([...new Set(reasons)], reasons.length === 0);
}

export function regimeApplicability(
  bundle: HfmDeepTechnicalTimeframeBundle,
  symbol: string,
): DtiSourceDecision {
  const reasons = bound(bundle.regime, symbol, bundle.timeframe, {
    contractId: MIF_MARKET_REGIME_CONTRACT_ID,
    contractVersion: MIF_MARKET_REGIME_CONTRACT_VERSION,
    engineId: MIF_MARKET_REGIME_ENGINE_ID,
    engineVersion: MIF_MARKET_REGIME_ENGINE_VERSION,
  });
  reasons.push(...qualityBind(bundle, bundle.regime?.qualityRef, symbol));
  if (!bundle.regime?.inputIdentity) reasons.push("MISSING_SOURCE_IDENTITY");
  if (
    bundle.regime?.diagnostics?.graphIdentity
    && bundle.marketStructure?.canonicalSwingGraph?.graphIdentity
    && bundle.regime.diagnostics.graphIdentity !== bundle.marketStructure.canonicalSwingGraph.graphIdentity
  ) {
    reasons.push("WRONG_GRAPH");
  }
  return decide([...new Set(reasons)], reasons.length === 0);
}

export function levelsApplicability(
  assessment: HfmDeepTechnicalTimeframeBundle["supportResistance"] | HfmDeepTechnicalTimeframeBundle["liquidityReference"],
  symbol: string,
  timeframe: string,
  bundle?: HfmDeepTechnicalTimeframeBundle,
  expected?: ExpectedSourceContract,
): DtiSourceDecision {
  const reasons = bound(assessment, symbol, timeframe, expected);
  if (bundle) reasons.push(...qualityBind(bundle, assessment?.qualityRef, symbol));
  if (reasons.length) return decide([...new Set(reasons)], false);
  return {
    capability: "REUSED_AND_VERIFIED",
    applicable: true,
    eligible: false,
    reasons: ["CONTEXT_ONLY_NOT_INDEPENDENT_DIRECTION"],
  };
}

export function momentumApplicability(
  bundle: HfmDeepTechnicalTimeframeBundle,
  symbol: string,
): DtiSourceDecision {
  const reasons = bound(bundle.momentum, symbol, bundle.timeframe, {
    contractId: MIF_MOMENTUM_CONTRACT_ID,
    contractVersion: MIF_MOMENTUM_CONTRACT_VERSION,
    engineId: MIF_MOMENTUM_ENGINE_ID,
    engineVersion: MIF_MOMENTUM_ENGINE_VERSION,
  });
  reasons.push(...qualityBind(bundle, bundle.momentum?.qualityRef, symbol));
  if (!bundle.momentum?.inputIdentity) reasons.push("MISSING_SOURCE_IDENTITY");
  if (bundle.momentum && bundle.momentum.confirmedEligible === false) reasons.push("MOMENTUM_NOT_CONFIRMED");
  return decide([...new Set(reasons)], reasons.length === 0);
}

function reasonsFree(reasons: string[]): boolean {
  return reasons.length === 0;
}

export function pressureApplicability(
  bundle: HfmDeepTechnicalTimeframeBundle,
  symbol: string,
  atSec: number,
): DtiSourceDecision {
  const reasons = bound(bundle.buyerSellerPressure, symbol, bundle.timeframe, {
    contractId: MIF_BUYER_SELLER_PRESSURE_CONTRACT_ID,
    contractVersion: MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION,
    engineId: MIF_BUYER_SELLER_PRESSURE_ENGINE_ID,
    engineVersion: MIF_BUYER_SELLER_PRESSURE_ENGINE_VERSION,
  });
  reasons.push(...qualityBind(bundle, bundle.buyerSellerPressure?.qualityRef, symbol));
  if (!bundle.buyerSellerPressure?.inputIdentity) reasons.push("MISSING_SOURCE_IDENTITY");
  if (!reasons.length && !currentPressureVote(bundle.buyerSellerPressure, symbol, bundle.timeframe, atSec)) {
    return {
      capability: "INSUFFICIENT_DATA",
      applicable: true,
      eligible: false,
      reasons: ["PRESSURE_NOT_CURRENT"],
    };
  }
  return decide(reasons, reasons.length === 0);
}

export function fibonacciApplicability(
  bundle: HfmDeepTechnicalTimeframeBundle,
  symbol: string,
  at: string,
  scope: DtiEvaluationScope,
): DtiSourceDecision {
  const fib = bundle.fibonacci;
  if (!fib) return decide(["MISSING"], false);
  const reasons = bound(fib, symbol, bundle.timeframe);
  const applicable = applicableFibAs(fib, scope, symbol, bundle.timeframe, at)
    && bundle.marketStructure?.canonicalSwingGraph?.graphIdentity === fib.evidence?.graphIdentity
    && bundle.integrity?.inputIdentity === fib.qualityRef?.inputIdentity;
  if (!reasons.length && !applicable) reasons.push("FIBONACCI_NOT_APPLICABLE");
  return decide(reasons, reasons.length === 0 && applicable);
}

export function chartPatternApplicability(
  bundle: HfmDeepTechnicalTimeframeBundle,
  symbol: string,
): DtiSourceDecision {
  const chart = bundle.chartPatterns;
  if (!chart) return decide(["MISSING"], false);
  const authority = chart.causalAuthority;
  const verified = !!authority && verifiedPatternAuthority(authority) && authority.eligible === true
    && authority.symbol === symbol
    && text(authority.timeframe) === text(bundle.timeframe)
    && bundle.marketStructure?.canonicalSwingGraph?.graphIdentity === authority.graphIdentity
    && bundle.integrity?.inputIdentity === authority.quality?.inputIdentity;
  return decide(verified ? [] : ["CHART_PATTERN_AUTHORITY_UNVERIFIED"], verified);
}

export function unifiedApplicability(
  bundle: HfmDeepTechnicalTimeframeBundle,
  symbol: string,
): DtiSourceDecision {
  if (!bundle.unified) return decide(["MISSING"], false);
  const verified = verifyUnifiedAssessment(bundle.unified, { symbol, timeframe: bundle.timeframe });
  if (!verified.verified) return decide(["UNIFIED_UNVERIFIED"], false);
  return decide([], verified.eligible === true);
}

export interface HarmonicApplicability extends DtiSourceDecision {
  outcome: "CONFIRMED" | "NO_MATCH" | "WITHHELD" | "UNAVAILABLE";
  consumer?: MifHarmonicConsumerApplicability;
}

/** Anchor dependencies in the proof must come from the revisions this bundle observed. */
function harmonicSnapshotMismatch(bundle: HfmDeepTechnicalTimeframeBundle): boolean {
  const authority = bundle.sourceObservationAuthority;
  if (!authority) return false;
  if (authority.sourceObservationDigest !== bundle.sourceObservationDigest || !Array.isArray(authority.observations)) return true;
  const byOpen = new Map(authority.observations.map((o) => [o.openUtcSec, o]));
  type Dep = { openUtc?: number | null; available?: number | null; revision?: string | number | null };
  const anchors: ReadonlyArray<{ dependencies?: readonly Dep[] }> = bundle.harmonic?.evidence?.anchors ?? [];
  return anchors.some((anchor) => (anchor.dependencies ?? []).some((dep) => {
    const o = byOpen.get(dep.openUtc ?? null);
    return !o || o.availableUtcSec !== dep.available || o.revisionId !== (dep.revision == null ? null : String(dep.revision));
  }));
}

/** P13-F037: consumer decision shared by DTI and the production orchestrators. */
export function harmonicConsumerApplicability(
  bundle: HfmDeepTechnicalTimeframeBundle,
  symbol: string,
  at: string,
  scope: DtiEvaluationScope,
): MifHarmonicConsumerApplicability | null {
  const harmonic = bundle.harmonic;
  if (!harmonic) return null;
  return evaluateHarmonicConsumerApplicability(harmonic, {
    consumer: "DTI",
    evaluationScope: scope,
    symbol,
    timeframe: bundle.timeframe,
    assessmentTimestamp: at,
    graphIdentity: bundle.marketStructure?.canonicalSwingGraph?.graphIdentity ?? null,
    qualityInputIdentity: bundle.integrity?.inputIdentity ?? null,
    qualityStatus: bundle.integrity?.status ?? null,
    stale: bundle.tipCandleState === "STALE",
    extraReasons: harmonic.evidence?.eligible === true && harmonicSnapshotMismatch(bundle) ? ["SOURCE_SNAPSHOT_MISMATCH"] : [],
  });
}

export function harmonicApplicability(
  bundle: HfmDeepTechnicalTimeframeBundle,
  symbol: string,
  at: string,
  scope: DtiEvaluationScope,
): HarmonicApplicability {
  const harmonic = bundle.harmonic;
  if (!harmonic) {
    return { ...decide(["MISSING"], false), outcome: "UNAVAILABLE" };
  }
  const reasons = bound(harmonic, symbol, bundle.timeframe);
  const consumer = harmonicConsumerApplicability(bundle, symbol, at, scope)!;
  const proofOk = consumer.applicable && verifiedHarmonicProof(harmonic.evidence)
    && harmonic.contractId === "kwizera.mif.harmonic-patterns.v2"
    && harmonic.contractVersion === "2.0.0"
    && harmonic.engineId === "mif-harmonic-patterns"
    && harmonic.engineVersion === "2.0.0"
    && harmonic.evidence?.symbol === symbol
    && text(harmonic.evidence?.timeframe) === text(bundle.timeframe)
    && harmonic.evidence?.evaluation === scope
    && harmonic.evidence?.cutoff === parseConsumerAsOfSec(at)
    && bundle.marketStructure?.canonicalSwingGraph?.graphIdentity === harmonic.evidence?.graphIdentity
    && bundle.integrity?.inputIdentity === harmonic.qualityRef?.inputIdentity;
  if (!reasons.length && !proofOk) reasons.push("HARMONIC_AUTHORITY_UNVERIFIED");
  const verifiedNoCandidates = reasons.length === 1
    && reasons[0] === "INSUFFICIENT_DATA"
    && (harmonic.detections ?? []).length === 0
    && (harmonic.findings ?? []).some((finding) => finding.code === "NO_CANDIDATES")
    && !(harmonic.findings ?? []).some((finding) => finding.severity === "blocking")
    && ["VALID", "WARNING"].includes(String(harmonic.qualityRef?.status || ""))
    && proofOk;
  if (verifiedNoCandidates) {
    return {
      consumer,
      capability: "REUSED_AND_VERIFIED",
      applicable: true,
      eligible: false,
      reasons: ["NO_MATCH"],
      outcome: "NO_MATCH",
    };
  }
  if (reasons.length) {
    const decision = decide(reasons, false);
    return {
      ...decision,
      consumer: consumer.applicable
        ? { ...consumer, applicable: false, effectiveEligible: false, directionalUse: "NONE", referenceOnly: true, withholdingReasons: reasons }
        : consumer,
      capability: reasons.includes("BLOCKED") ? "BLOCKED" : "INSUFFICIENT_DATA",
      outcome: reasons.includes("MISSING") ? "UNAVAILABLE" : "WITHHELD",
    };
  }
  const confirmed = (harmonic.detections ?? []).some((d) =>
    d.eligible === true && d.lifecycle === "CONFIRMED" && d.prz?.convergenceOk === true,
  );
  if (confirmed && consumer.effectiveEligible) {
    return { consumer, capability: "REUSED_AND_VERIFIED", applicable: true, eligible: true, reasons: [], outcome: "CONFIRMED" };
  }
  const formingOrFailed = (harmonic.detections ?? []).some((d) =>
    ["FORMING", "FAILED", "INVALIDATED"].includes(String(d.lifecycle || "").toUpperCase()),
  );
  if (!confirmed && (harmonic.detections ?? []).length === 0) {
    return {
      consumer,
      capability: "REUSED_AND_VERIFIED",
      applicable: true,
      eligible: false,
      reasons: ["NO_MATCH"],
      outcome: "NO_MATCH",
    };
  }
  return {
    consumer,
    capability: "REUSED_AND_VERIFIED",
    applicable: true,
    eligible: false,
    reasons: [formingOrFailed ? "NON_CONFIRMED_HARMONIC" : "NO_DIRECTIONAL_HARMONIC"],
    outcome: "WITHHELD",
  };
}
