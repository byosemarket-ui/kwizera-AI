/**
 * Engine 4 — Phase 4B.1 factory for immutable quality results.
 * Does not invent missing evidence; rejects malformed findings.
 */
import { createHash } from "node:crypto";
import {
  E4_QUALITY_CONTRACT_ID,
  E4_QUALITY_RULE_VERSION,
  E4_QUALITY_SCHEMA_VERSION,
  E4_SAFETY,
} from "./contracts.js";
import {
  deriveQualityStatusFromFindings,
  deriveSeverityFromFindings,
} from "./derive-rollup.js";
import type {
  E4QualityFinding,
  E4QualityResult,
  E4QualityResultInput,
} from "./types.js";
import { validateE4QualityResult } from "./validate-contract.js";

function stableSerialize(value: unknown): string {
  return JSON.stringify(value, (_key, v) => {
    if (v === undefined) return undefined;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const obj = v as Record<string, unknown>;
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(obj).sort()) sorted[k] = obj[k];
      return sorted;
    }
    return v;
  });
}

function deepFreeze<T>(value: T): T {
  if (!value || typeof value !== "object") return value;
  Object.freeze(value);
  for (const v of Object.values(value as object)) {
    if (v && typeof v === "object" && !Object.isFrozen(v)) deepFreeze(v);
  }
  return value;
}

function cloneFinding(f: E4QualityFinding): E4QualityFinding {
  return {
    code: f.code,
    severity: f.severity,
    statusContribution: f.statusContribution,
    message: f.message,
    affectedFields: [...f.affectedFields],
    evidenceRefs: { ...f.evidenceRefs },
    blockingDefault: f.blockingDefault,
  };
}

/**
 * Build a deterministic qualityId from evaluation content (excludes wall-clock uniqueness
 * beyond evaluatedAtMs so identical inputs at the same ms yield the same id).
 */
export function computeE4QualityId(payload: {
  schemaVersion: string;
  ruleVersion: string;
  dataKind: string;
  symbol: string;
  timeframe: string | null;
  sourceId: string;
  evaluatedAtMs: number;
  qualityStatus: string;
  severity: string;
  findings: readonly E4QualityFinding[];
  lineage: E4QualityResult["lineage"];
  recoveryState: string;
}): string {
  const digest = createHash("sha256")
    .update(
      stableSerialize({
        schemaVersion: payload.schemaVersion,
        ruleVersion: payload.ruleVersion,
        dataKind: payload.dataKind,
        symbol: payload.symbol,
        timeframe: payload.timeframe,
        sourceId: payload.sourceId,
        evaluatedAtMs: payload.evaluatedAtMs,
        qualityStatus: payload.qualityStatus,
        severity: payload.severity,
        findings: payload.findings.map((f) => ({
          code: f.code,
          severity: f.severity,
          statusContribution: f.statusContribution,
          message: f.message,
          affectedFields: f.affectedFields,
          evidenceRefs: f.evidenceRefs,
          blockingDefault: f.blockingDefault,
        })),
        lineage: {
          providerId: payload.lineage.providerId,
          sourceId: payload.lineage.sourceId,
          quoteVersionId: payload.lineage.quoteVersionId ?? null,
          snapshotId: payload.lineage.snapshotId ?? null,
          snapshotHash: payload.lineage.snapshotHash ?? null,
          candleIdentity: payload.lineage.candleIdentity ?? null,
          parentQualityId: payload.lineage.parentQualityId ?? null,
          evaluatedAgainstVersions: payload.lineage.evaluatedAgainstVersions,
        },
        recoveryState: payload.recoveryState,
      }),
      "utf8",
    )
    .digest("hex");
  return digest;
}

export class E4QualityContractError extends Error {
  readonly issues: Array<{ path: string; message: string }>;
  constructor(message: string, issues: Array<{ path: string; message: string }>) {
    super(message);
    this.name = "E4QualityContractError";
    this.issues = issues;
  }
}

/**
 * Create an immutable E4QualityResult.
 * - Derives qualityStatus/severity from findings (findings are source of truth).
 * - Assigns a new qualityId for this evaluation content.
 * - Deep-freezes the result (mutations throw in strict mode / are no-ops otherwise).
 */
export function createE4QualityResult(input: E4QualityResultInput): E4QualityResult {
  const symbol = String(input.symbol || "").trim().toUpperCase();
  const sourceId = String(input.sourceId || "").trim();
  if (!symbol) throw new E4QualityContractError("symbol required", [{ path: "symbol", message: "required" }]);
  if (!sourceId) {
    throw new E4QualityContractError("sourceId required", [{ path: "sourceId", message: "required" }]);
  }

  const findings = (input.findings ?? []).map(cloneFinding);
  const qualityStatus = deriveQualityStatusFromFindings(findings);
  const severity = deriveSeverityFromFindings(findings);

  const evaluatedAtMs =
    typeof input.evaluatedAtMs === "number" && Number.isFinite(input.evaluatedAtMs)
      ? input.evaluatedAtMs
      : Date.now();
  const evaluatedAt =
    input.evaluatedAt && Number.isFinite(Date.parse(input.evaluatedAt))
      ? input.evaluatedAt
      : new Date(evaluatedAtMs).toISOString();

  const schemaVersion = input.schemaVersion ?? E4_QUALITY_SCHEMA_VERSION;
  const ruleVersion = input.ruleVersion ?? E4_QUALITY_RULE_VERSION;

  const lineage: E4QualityResult["lineage"] = {
    providerId: "HFM_MT5",
    sourceId: input.lineage.sourceId || sourceId,
    quoteVersionId: input.lineage.quoteVersionId ?? null,
    candleIdentity: input.lineage.candleIdentity ?? null,
    snapshotId: input.lineage.snapshotId ?? null,
    snapshotHash: input.lineage.snapshotHash ?? null,
    parentQualityId: input.lineage.parentQualityId ?? null,
    evaluatedAgainstVersions: {
      engine1: input.lineage.evaluatedAgainstVersions?.engine1,
      engine2: input.lineage.evaluatedAgainstVersions?.engine2,
      engine3: input.lineage.evaluatedAgainstVersions?.engine3,
      engine4RuleVersion:
        input.lineage.evaluatedAgainstVersions?.engine4RuleVersion ?? ruleVersion,
    },
  };

  const recoveryState = input.recoveryState ?? "NONE";
  const qualityId = computeE4QualityId({
    schemaVersion,
    ruleVersion,
    dataKind: input.dataKind,
    symbol,
    timeframe: input.timeframe ?? null,
    sourceId,
    evaluatedAtMs,
    qualityStatus,
    severity,
    findings,
    lineage,
    recoveryState,
  });

  const result: E4QualityResult = {
    contractId: E4_QUALITY_CONTRACT_ID,
    schemaVersion,
    ruleVersion,
    qualityId,
    dataKind: input.dataKind,
    symbol,
    timeframe: input.timeframe ?? null,
    sourceId,
    evaluatedAt,
    evaluatedAtMs,
    qualityStatus,
    severity,
    findings,
    freshness: {
      snapshotAgeSec: input.freshness.snapshotAgeSec,
      tickAgeSec: input.freshness.tickAgeSec,
      receiptAgeSec: input.freshness.receiptAgeSec,
      tipAgeSec: input.freshness.tipAgeSec,
      quoteFreshnessStatus: input.freshness.quoteFreshnessStatus,
      marketSessionState: input.freshness.marketSessionState,
      feedAvailability: input.freshness.feedAvailability,
      feedProcessStates: [...(input.freshness.feedProcessStates ?? [])],
    },
    completeness: input.completeness
      ? {
          requiredTimeframesPresent: [...input.completeness.requiredTimeframesPresent],
          requiredTimeframesMissing: [...input.completeness.requiredTimeframesMissing],
          candleCountByTf: { ...input.completeness.candleCountByTf },
          missingBarRatioByTf: { ...input.completeness.missingBarRatioByTf },
          partialSnapshot: input.completeness.partialSnapshot,
        }
      : null,
    integrity: {
      ohlcValid: input.integrity.ohlcValid,
      duplicatesDetected: input.integrity.duplicatesDetected,
      conflictingRevision: input.integrity.conflictingRevision,
      utcProvenanceTrusted: input.integrity.utcProvenanceTrusted,
      sourceIdPreserved: input.integrity.sourceIdPreserved,
      c7Verdict: input.integrity.c7Verdict,
    },
    lineage,
    recoveryState,
    consumerDecisions: input.consumerDecisions
      ? Object.fromEntries(
          Object.entries(input.consumerDecisions).map(([k, d]) => [
            k,
            {
              ...d,
              placesOrders: false as const,
              acceptsForExecution: false as const,
              analyticalConfidenceIsNotWinProbability: true as const,
              blockingFindings: [...d.blockingFindings],
              warningFindings: [...d.warningFindings],
            },
          ]),
        )
      : undefined,
    placesOrders: E4_SAFETY.placesOrders,
    acceptsForExecution: E4_SAFETY.acceptsForExecution,
    analyticalConfidenceIsNotWinProbability: E4_SAFETY.analyticalConfidenceIsNotWinProbability,
  };

  const validation = validateE4QualityResult(result);
  if (!validation.ok) {
    throw new E4QualityContractError("created quality result failed validation", validation.issues);
  }

  return deepFreeze(result);
}
