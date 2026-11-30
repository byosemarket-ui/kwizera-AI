/**
 * Engine 4 — Phase 4B.6 pure shadow evaluation helpers.
 */
import { createHash } from "node:crypto";
import {
  E4_SAFETY,
  E4_SHADOW_CONTRACT_ID,
  E4_SHADOW_SCHEMA_VERSION,
} from "../contracts.js";
import { aggregateE4Quality } from "../aggregate.js";
import { evaluateE4ConsumerPolicy } from "../consumer-policy.js";
import type {
  E4AggregationSource,
  E4ConsumerId,
  E4ConsumerPolicyResult,
  E4DataKind,
  E4PolicyDecision,
  E4QualityResult,
} from "../types.js";
import type {
  E4ShadowEvaluateFailure,
  E4ShadowEvaluateSuccess,
  E4ShadowIdentity,
  E4ShadowLegacyDecision,
  E4ShadowRecord,
} from "./types.js";

function shadowId(parts: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
}

export function mapLegacyStatusToPolicyDecision(
  status: string | null | undefined,
): E4PolicyDecision | null {
  const s = String(status ?? "").trim().toUpperCase();
  if (!s) return null;
  switch (s) {
    case "VALID":
    case "OK":
    case "NORMAL":
    case "COMPLETED":
    case "WARNING": // MIF WARNING is not DEGRADED alone
      return "NORMAL";
    case "DEGRADED":
    case "RESTRICTED":
    case "PARTIAL":
      return "RESTRICTED";
    case "STALE":
    case "DISPLAY_ONLY":
      return "DISPLAY_ONLY";
    case "INCOMPLETE":
    case "INVALID":
    case "UNAVAILABLE":
    case "BLOCKED":
    case "FAILED":
    case "SKIPPED":
      return "BLOCKED";
    default:
      return null;
  }
}

export function compareShadowDecisions(input: {
  identityOk: boolean;
  identityReasons: string[];
  policyDecision: E4PolicyDecision | null;
  legacyMapped: E4PolicyDecision | null;
  qualityStatus: string | null;
  legacyStatus: string | null;
}): { outcome: E4ShadowRecord["comparisonOutcome"]; reasons: string[] } {
  if (!input.identityOk) {
    return { outcome: "NOT_COMPARABLE", reasons: [...input.identityReasons] };
  }
  if (input.policyDecision == null || input.legacyMapped == null) {
    return {
      outcome: "NOT_COMPARABLE",
      reasons: [
        ...input.identityReasons,
        input.policyDecision == null ? "missing_e4_policy_decision" : "",
        input.legacyMapped == null ? "missing_legacy_mapped_decision" : "",
      ].filter(Boolean),
    };
  }
  if (input.policyDecision === input.legacyMapped) {
    return {
      outcome: "MATCH",
      reasons: [
        `policy=${input.policyDecision}`,
        `legacyMapped=${input.legacyMapped}`,
        `qualityStatus=${input.qualityStatus}`,
        `legacyStatus=${input.legacyStatus}`,
      ],
    };
  }
  return {
    outcome: "DIFFERENT",
    reasons: [
      `e4_policy=${input.policyDecision}`,
      `legacy_mapped=${input.legacyMapped}`,
      `qualityStatus=${input.qualityStatus}`,
      `legacyStatus=${input.legacyStatus}`,
    ],
  };
}

function baseRecord(partial: Partial<E4ShadowRecord> & {
  consumerId: E4ConsumerId;
  evaluatedAtMs: number;
  identity: E4ShadowIdentity;
  legacy: E4ShadowLegacyDecision;
  comparisonOutcome: E4ShadowRecord["comparisonOutcome"];
}): E4ShadowRecord {
  return {
    contractId: E4_SHADOW_CONTRACT_ID,
    schemaVersion: E4_SHADOW_SCHEMA_VERSION,
    shadowEvaluationId:
      partial.shadowEvaluationId ??
      shadowId({
        consumerId: partial.consumerId,
        evaluatedAtMs: partial.evaluatedAtMs,
        qualityId: partial.qualityId ?? null,
        snapshotHash: partial.identity.snapshotHash,
      }),
    evaluatedAt: new Date(partial.evaluatedAtMs).toISOString(),
    evaluatedAtMs: partial.evaluatedAtMs,
    consumerId: partial.consumerId,
    identity: partial.identity,
    qualityId: partial.qualityId ?? null,
    ruleVersion: partial.ruleVersion ?? null,
    qualityStatus: partial.qualityStatus ?? null,
    severity: partial.severity ?? null,
    findingCodes: partial.findingCodes ?? [],
    policyDecision: partial.policyDecision ?? null,
    policyReasonCodes: partial.policyReasonCodes ?? [],
    policyRestrictions: partial.policyRestrictions ?? [],
    recoveryState: partial.recoveryState ?? null,
    legacy: partial.legacy,
    comparisonOutcome: partial.comparisonOutcome,
    comparisonReasons: partial.comparisonReasons ?? [],
    evaluationErrors: partial.evaluationErrors ?? [],
    observationalOnly: true,
    doesNotAuthorizeOrBlock: true,
    placesOrders: E4_SAFETY.placesOrders,
    acceptsForExecution: E4_SAFETY.acceptsForExecution,
    analyticalConfidenceIsNotWinProbability:
      E4_SAFETY.analyticalConfidenceIsNotWinProbability,
  };
}

export interface BuildE4ShadowEvaluationInput {
  consumerId: E4ConsumerId;
  dataKind: E4DataKind;
  symbol: string;
  timeframe?: string | null;
  sourceId: string;
  sources: readonly E4AggregationSource[];
  freshness: E4QualityResult["freshness"];
  integrity: E4QualityResult["integrity"];
  lineage: {
    providerId?: "HFM_MT5";
    sourceId: string;
    quoteVersionId?: string | null;
    snapshotHash?: string | null;
    snapshotId?: string | null;
  };
  legacy: E4ShadowLegacyDecision;
  expectedIdentity?: {
    quoteVersionId?: string | null;
    snapshotHash?: string | null;
  };
  phase2Approval?: {
    approvedForAiReasoning: boolean;
    approvedForAiReason?: string | null;
  } | null;
  candleFormation?: "forming" | "closed" | "unknown" | null;
  evaluatedAtMs?: number;
  completeness?: E4QualityResult["completeness"];
}

/**
 * Aggregate + policy-evaluate for shadow comparison. Pure except Date for default ms.
 * Never authorizes or blocks callers.
 */
export function buildE4ShadowEvaluation(
  input: BuildE4ShadowEvaluationInput,
): E4ShadowEvaluateSuccess | E4ShadowEvaluateFailure {
  const evaluatedAtMs = input.evaluatedAtMs ?? Date.now();
  const identity: E4ShadowIdentity = {
    symbol: String(input.symbol || "").trim().toUpperCase() || null,
    timeframe: input.timeframe ?? null,
    dataKind: input.dataKind,
    sourceId: String(input.sourceId || "").trim() || null,
    quoteVersionId: input.lineage.quoteVersionId ?? null,
    snapshotHash: input.lineage.snapshotHash ?? null,
    snapshotId: input.lineage.snapshotId ?? null,
  };

  const identityReasons: string[] = [];
  if (!identity.symbol) identityReasons.push("missing_symbol");
  if (!identity.sourceId) identityReasons.push("missing_sourceId");
  if (!identity.snapshotHash && !identity.quoteVersionId) {
    identityReasons.push("missing_snapshotHash_and_quoteVersionId");
  }

  const expectedQv = input.expectedIdentity?.quoteVersionId ?? null;
  const expectedHash = input.expectedIdentity?.snapshotHash ?? null;
  if (expectedQv && identity.quoteVersionId && expectedQv !== identity.quoteVersionId) {
    identityReasons.push("quoteVersionId_mismatch");
  }
  if (expectedHash && identity.snapshotHash && expectedHash !== identity.snapshotHash) {
    identityReasons.push("snapshotHash_mismatch");
  }
  // Fail-closed: expected identity present but quality lineage missing the field
  if (expectedQv && !identity.quoteVersionId) identityReasons.push("missing_quoteVersionId_for_expected");
  if (expectedHash && !identity.snapshotHash) identityReasons.push("missing_snapshotHash_for_expected");

  const identityOk = identityReasons.length === 0;

  if (!identityOk) {
    const record = baseRecord({
      consumerId: input.consumerId,
      evaluatedAtMs,
      identity,
      legacy: input.legacy,
      comparisonOutcome: "NOT_COMPARABLE",
      comparisonReasons: identityReasons,
      evaluationErrors: identityReasons,
    });
    return { ok: false, record };
  }

  const agg = aggregateE4Quality({
    dataKind: input.dataKind,
    symbol: identity.symbol!,
    timeframe: identity.timeframe,
    sourceId: identity.sourceId!,
    evaluatedAtMs,
    sources: input.sources,
    freshness: input.freshness,
    completeness: input.completeness ?? null,
    integrity: input.integrity,
    lineage: {
      providerId: "HFM_MT5",
      sourceId: identity.sourceId!,
      quoteVersionId: identity.quoteVersionId,
      snapshotHash: identity.snapshotHash,
      snapshotId: identity.snapshotId,
    },
  });

  if (!agg.ok) {
    const record = baseRecord({
      consumerId: input.consumerId,
      evaluatedAtMs,
      identity,
      legacy: input.legacy,
      comparisonOutcome: "NOT_COMPARABLE",
      comparisonReasons: agg.errors.map((e) => `${e.path}:${e.message}`),
      evaluationErrors: agg.errors.map((e) => `${e.path}:${e.message}`),
    });
    return { ok: false, record };
  }

  const quality = agg.result;
  let policy: E4ConsumerPolicyResult | null = null;
  const policyEval = evaluateE4ConsumerPolicy({
    quality,
    consumer: input.consumerId,
    phase2Approval: input.phase2Approval,
    candleFormation: input.candleFormation,
    evaluatedAtMs,
  });
  if (!policyEval.ok) {
    const record = baseRecord({
      consumerId: input.consumerId,
      evaluatedAtMs,
      identity,
      qualityId: quality.qualityId,
      ruleVersion: quality.ruleVersion,
      qualityStatus: quality.qualityStatus,
      severity: quality.severity,
      findingCodes: quality.findings.map((f) => f.code),
      recoveryState: quality.recoveryState,
      legacy: input.legacy,
      comparisonOutcome: "NOT_COMPARABLE",
      comparisonReasons: policyEval.errors.map((e) => `${e.path}:${e.message}`),
      evaluationErrors: policyEval.errors.map((e) => `${e.path}:${e.message}`),
    });
    return { ok: false, record };
  }
  policy = policyEval.result;

  const legacyMapped =
    input.legacy.mappedDecision ?? mapLegacyStatusToPolicyDecision(input.legacy.status);
  const cmp = compareShadowDecisions({
    identityOk: true,
    identityReasons: [],
    policyDecision: policy.decision,
    legacyMapped,
    qualityStatus: quality.qualityStatus,
    legacyStatus: input.legacy.status,
  });

  const record = baseRecord({
    consumerId: input.consumerId,
    evaluatedAtMs,
    identity,
    qualityId: quality.qualityId,
    ruleVersion: quality.ruleVersion,
    qualityStatus: quality.qualityStatus,
    severity: quality.severity,
    findingCodes: quality.findings.map((f) => f.code),
    policyDecision: policy.decision,
    policyReasonCodes: [...policy.reasonCodes],
    policyRestrictions: [...policy.restrictions],
    recoveryState: quality.recoveryState,
    legacy: {
      ...input.legacy,
      mappedDecision: legacyMapped,
    },
    comparisonOutcome: cmp.outcome,
    comparisonReasons: cmp.reasons,
    evaluationErrors: [],
  });

  return { ok: true, record };
}

/** Explicit fail-closed shadow record when identity/adapter evaluation cannot proceed. */
export function buildNotComparableShadowRecord(input: {
  consumerId: E4ConsumerId;
  identity: E4ShadowIdentity;
  legacy: E4ShadowLegacyDecision;
  reasons: string[];
  evaluatedAtMs?: number;
}): E4ShadowEvaluateFailure {
  const evaluatedAtMs = input.evaluatedAtMs ?? Date.now();
  return {
    ok: false,
    record: baseRecord({
      consumerId: input.consumerId,
      evaluatedAtMs,
      identity: input.identity,
      legacy: input.legacy,
      comparisonOutcome: "NOT_COMPARABLE",
      comparisonReasons: input.reasons,
      evaluationErrors: input.reasons,
    }),
  };
}

/**
 * Fail-isolated runner: never throws; store failures are swallowed.
 */
export function runE4ShadowEvaluationIsolated(
  build: () => E4ShadowEvaluateSuccess | E4ShadowEvaluateFailure,
  persist: (record: E4ShadowRecord) => { stored: boolean; duplicate: boolean; error: string | null },
): { record: E4ShadowRecord | null; storeError: string | null; buildError: string | null } {
  try {
    const out = build();
    let storeError: string | null = null;
    try {
      const persisted = persist(out.record);
      storeError = persisted.error;
    } catch (err) {
      storeError = err instanceof Error ? err.message : String(err);
    }
    return { record: out.record, storeError, buildError: null };
  } catch (err) {
    return {
      record: null,
      storeError: null,
      buildError: err instanceof Error ? err.message : String(err),
    };
  }
}
