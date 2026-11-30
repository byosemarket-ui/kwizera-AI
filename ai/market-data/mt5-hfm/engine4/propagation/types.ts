/**
 * Engine 4D — wire attachment types (additive; observational).
 * Engine 4E — additive e4Policy projection (enforcementActive only when flag ON).
 * Uses canonical E4QualityResult — does not invent a competing schema.
 */
import type { E4PolicyWire } from "../enforce/types.js";
import type { E4QualityFinding, E4QualityResult, E4QualityStatus, E4Severity } from "../types.js";

/** Safe, non-sensitive error envelope for wire failures. */
export interface E4QualityWireError {
  code: string;
  message: string;
  /** Optional short path hints (never stack traces / credentials). */
  paths?: string[];
}

/**
 * REST wire quality — full validated findings; consumerDecisions omitted (owner 4D decision).
 */
export type E4QualityWireRest = Omit<E4QualityResult, "consumerDecisions">;

/** Bounded findings summary for SSE (not unbounded full findings). */
export interface E4QualityFindingsSummary {
  count: number;
  codes: string[];
  topSeverity: E4Severity | null;
  truncated: boolean;
}

/**
 * SSE compact projection — same identity/status/lineage; compact findings.
 */
export interface E4QualityWireSse {
  contractId: E4QualityResult["contractId"];
  schemaVersion: string;
  ruleVersion: string;
  qualityId: string;
  dataKind: E4QualityResult["dataKind"];
  symbol: string;
  timeframe: string | null;
  sourceId: string;
  evaluatedAt: string;
  evaluatedAtMs: number;
  qualityStatus: E4QualityStatus;
  severity: E4Severity;
  findingsSummary: E4QualityFindingsSummary;
  freshness: E4QualityResult["freshness"];
  completeness: E4QualityResult["completeness"];
  integrity: E4QualityResult["integrity"];
  lineage: E4QualityResult["lineage"];
  recoveryState: E4QualityResult["recoveryState"];
  placesOrders: false;
  acceptsForExecution: false;
  analyticalConfidenceIsNotWinProbability: true;
}

export interface E4QualityAttachmentRest {
  e4Quality: E4QualityWireRest | null;
  e4QualityError: E4QualityWireError | null;
  /** Additive 4E policy projection — absent when not evaluated. */
  e4Policy?: E4PolicyWire | null;
}

export interface E4QualityAttachmentSse {
  e4Quality: E4QualityWireSse | null;
  e4QualityError: E4QualityWireError | null;
  e4Policy?: E4PolicyWire | null;
}

export const E4_SSE_FINDINGS_SUMMARY_MAX_CODES = 8 as const;

export type { E4QualityFinding, E4QualityResult };
