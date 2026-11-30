/**
 * Engine 4 — Phase 4B.1 contract shape validation (pure).
 * Does not invent missing evidence; reports issues only.
 */
import {
  E4_QUALITY_CONTRACT_ID,
  E4_QUALITY_SCHEMA_VERSION,
} from "./contracts.js";
import {
  E4_CONSUMER_MODES,
  E4_DATA_KINDS,
  E4_QUALITY_STATUSES,
  E4_RECOVERY_STATES,
  E4_SEVERITIES,
  type E4ContractValidationIssue,
  type E4ContractValidationResult,
  type E4QualityFinding,
  type E4QualityResult,
} from "./types.js";

function issue(path: string, message: string): E4ContractValidationIssue {
  return { path, message };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function validateFinding(
  f: unknown,
  path: string,
  issues: E4ContractValidationIssue[],
): void {
  if (!isRecord(f)) {
    issues.push(issue(path, "finding must be an object"));
    return;
  }
  if (typeof f.code !== "string" || !f.code.trim()) {
    issues.push(issue(`${path}.code`, "code must be a non-empty string"));
  }
  if (!E4_SEVERITIES.includes(f.severity as never)) {
    issues.push(issue(`${path}.severity`, `invalid severity ${String(f.severity)}`));
  }
  if (!E4_QUALITY_STATUSES.includes(f.statusContribution as never)) {
    issues.push(
      issue(
        `${path}.statusContribution`,
        `invalid statusContribution ${String(f.statusContribution)}`,
      ),
    );
  }
  if (typeof f.message !== "string") {
    issues.push(issue(`${path}.message`, "message must be a string"));
  }
  if (!Array.isArray(f.affectedFields) || f.affectedFields.some((x) => typeof x !== "string")) {
    issues.push(issue(`${path}.affectedFields`, "affectedFields must be string[]"));
  }
  if (!isRecord(f.evidenceRefs)) {
    issues.push(issue(`${path}.evidenceRefs`, "evidenceRefs must be an object"));
  }
  if (typeof f.blockingDefault !== "boolean") {
    issues.push(issue(`${path}.blockingDefault`, "blockingDefault must be boolean"));
  }
}

/**
 * Validate an unknown payload as E4QualityResult.
 * Malformed inputs return ok:false with issues — never throw.
 */
export function validateE4QualityResult(input: unknown): E4ContractValidationResult {
  const issues: E4ContractValidationIssue[] = [];
  if (!isRecord(input)) {
    return { ok: false, issues: [issue("$", "quality result must be an object")] };
  }

  if (input.contractId !== E4_QUALITY_CONTRACT_ID) {
    issues.push(issue("contractId", `expected ${E4_QUALITY_CONTRACT_ID}`));
  }
  if (typeof input.schemaVersion !== "string" || !input.schemaVersion) {
    issues.push(issue("schemaVersion", "schemaVersion required"));
  } else if (input.schemaVersion !== E4_QUALITY_SCHEMA_VERSION) {
    issues.push(
      issue(
        "schemaVersion",
        `unsupported schemaVersion ${input.schemaVersion}; expected ${E4_QUALITY_SCHEMA_VERSION}`,
      ),
    );
  }
  if (typeof input.ruleVersion !== "string" || !input.ruleVersion) {
    issues.push(issue("ruleVersion", "ruleVersion required"));
  }
  if (typeof input.qualityId !== "string" || input.qualityId.length < 8) {
    issues.push(issue("qualityId", "qualityId must be a non-empty id (>=8 chars)"));
  }
  if (!E4_DATA_KINDS.includes(input.dataKind as never)) {
    issues.push(issue("dataKind", `invalid dataKind ${String(input.dataKind)}`));
  }
  if (typeof input.symbol !== "string" || !input.symbol.trim()) {
    issues.push(issue("symbol", "symbol required"));
  }
  if (!(input.timeframe === null || typeof input.timeframe === "string")) {
    issues.push(issue("timeframe", "timeframe must be string or null"));
  }
  if (typeof input.sourceId !== "string" || !input.sourceId.trim()) {
    issues.push(issue("sourceId", "sourceId required"));
  }
  if (typeof input.evaluatedAt !== "string" || !Number.isFinite(Date.parse(input.evaluatedAt))) {
    issues.push(issue("evaluatedAt", "evaluatedAt must be a valid ISO timestamp"));
  }
  if (typeof input.evaluatedAtMs !== "number" || !Number.isFinite(input.evaluatedAtMs)) {
    issues.push(issue("evaluatedAtMs", "evaluatedAtMs must be a finite number"));
  }
  if (!E4_QUALITY_STATUSES.includes(input.qualityStatus as never)) {
    issues.push(issue("qualityStatus", `invalid qualityStatus ${String(input.qualityStatus)}`));
  }
  if (!E4_SEVERITIES.includes(input.severity as never)) {
    issues.push(issue("severity", `invalid severity ${String(input.severity)}`));
  }
  if (!Array.isArray(input.findings)) {
    issues.push(issue("findings", "findings must be an array"));
  } else {
    input.findings.forEach((f, i) => validateFinding(f, `findings[${i}]`, issues));
  }
  if (!isRecord(input.freshness)) {
    issues.push(issue("freshness", "freshness facet required"));
  } else {
    const fa = input.freshness.feedAvailability;
    if (fa !== "AVAILABLE" && fa !== "UNAVAILABLE" && fa !== "UNKNOWN") {
      issues.push(issue("freshness.feedAvailability", "invalid feedAvailability"));
    }
  }
  if (!(input.completeness === null || isRecord(input.completeness))) {
    issues.push(issue("completeness", "completeness must be object or null"));
  }
  if (!isRecord(input.integrity)) {
    issues.push(issue("integrity", "integrity facet required"));
  }
  if (!isRecord(input.lineage)) {
    issues.push(issue("lineage", "lineage required"));
  } else {
    if (input.lineage.providerId !== "HFM_MT5") {
      issues.push(issue("lineage.providerId", "providerId must be HFM_MT5"));
    }
    if (typeof input.lineage.sourceId !== "string" || !input.lineage.sourceId) {
      issues.push(issue("lineage.sourceId", "lineage.sourceId required"));
    }
  }
  if (!E4_RECOVERY_STATES.includes(input.recoveryState as never)) {
    issues.push(issue("recoveryState", `invalid recoveryState ${String(input.recoveryState)}`));
  }
  if (input.placesOrders !== false) {
    issues.push(issue("placesOrders", "placesOrders must be false"));
  }
  if (input.acceptsForExecution !== false) {
    issues.push(issue("acceptsForExecution", "acceptsForExecution must be false"));
  }
  if (input.analyticalConfidenceIsNotWinProbability !== true) {
    issues.push(
      issue(
        "analyticalConfidenceIsNotWinProbability",
        "analyticalConfidenceIsNotWinProbability must be true",
      ),
    );
  }
  if (input.consumerDecisions != null) {
    if (!isRecord(input.consumerDecisions)) {
      issues.push(issue("consumerDecisions", "consumerDecisions must be an object"));
    } else {
      for (const [k, d] of Object.entries(input.consumerDecisions)) {
        if (!isRecord(d)) {
          issues.push(issue(`consumerDecisions.${k}`, "decision must be an object"));
          continue;
        }
        if (!E4_CONSUMER_MODES.includes(d.mode as never)) {
          issues.push(issue(`consumerDecisions.${k}.mode`, `invalid mode ${String(d.mode)}`));
        }
        if (d.placesOrders !== false || d.acceptsForExecution !== false) {
          issues.push(
            issue(`consumerDecisions.${k}`, "decision must keep trading safety flags false"),
          );
        }
      }
    }
  }

  return { ok: issues.length === 0, issues };
}

/** Type guard after validation. */
export function isE4QualityResult(input: unknown): input is E4QualityResult {
  return validateE4QualityResult(input).ok;
}

export function assertFindingShape(f: E4QualityFinding): E4ContractValidationResult {
  const issues: E4ContractValidationIssue[] = [];
  validateFinding(f, "finding", issues);
  return { ok: issues.length === 0, issues };
}
