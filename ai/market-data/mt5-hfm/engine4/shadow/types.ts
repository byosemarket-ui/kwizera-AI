/**
 * Engine 4 — Phase 4B.6 shadow evaluation record types (observational only).
 * A shadow record is never an authorization or production gate.
 */
import type { E4ConsumerId, E4DataKind, E4PolicyDecision, E4QualityStatus, E4Severity } from "../types.js";

export const E4_SHADOW_COMPARISON_OUTCOMES = [
  "MATCH",
  "DIFFERENT",
  "NOT_COMPARABLE",
] as const;
export type E4ShadowComparisonOutcome = (typeof E4_SHADOW_COMPARISON_OUTCOMES)[number];

export interface E4ShadowLegacyDecision {
  /** Free-form legacy status/decision label (e.g. Phase2 VALID, MIF BLOCKED, orch COMPLETED). */
  status: string | null;
  /** Optional mapped policy-like mode for comparison (never enforces). */
  mappedDecision: E4PolicyDecision | null;
  /** Opaque notes / codes from the legacy path. */
  notes: string[];
  approvedForAiReasoning?: boolean | null;
}

export interface E4ShadowIdentity {
  symbol: string | null;
  timeframe: string | null;
  dataKind: E4DataKind | null;
  sourceId: string | null;
  quoteVersionId: string | null;
  snapshotHash: string | null;
  snapshotId: string | null;
}

export interface E4ShadowRecord {
  contractId: "kwizera.hfm.engine4.shadow.v1";
  schemaVersion: string;
  shadowEvaluationId: string;
  evaluatedAt: string;
  evaluatedAtMs: number;
  consumerId: E4ConsumerId;
  identity: E4ShadowIdentity;
  qualityId: string | null;
  ruleVersion: string | null;
  qualityStatus: E4QualityStatus | null;
  severity: E4Severity | null;
  findingCodes: string[];
  policyDecision: E4PolicyDecision | null;
  policyReasonCodes: string[];
  policyRestrictions: string[];
  recoveryState: string | null;
  legacy: E4ShadowLegacyDecision;
  comparisonOutcome: E4ShadowComparisonOutcome;
  comparisonReasons: string[];
  evaluationErrors: string[];
  /** Explicit: observational only. */
  observationalOnly: true;
  doesNotAuthorizeOrBlock: true;
  placesOrders: false;
  acceptsForExecution: false;
  analyticalConfidenceIsNotWinProbability: true;
}

export interface E4ShadowEvaluateSuccess {
  ok: true;
  record: E4ShadowRecord;
}

export interface E4ShadowEvaluateFailure {
  ok: false;
  record: E4ShadowRecord;
}
