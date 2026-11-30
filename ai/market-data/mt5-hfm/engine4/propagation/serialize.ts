/**
 * Engine 4D — validate + project E4QualityResult for REST/SSE wire.
 */
import { E4_SAFETY } from "../contracts.js";
import { validateE4QualityResult } from "../validate-contract.js";
import type { E4QualityResult, E4Severity } from "../types.js";
import {
  E4_SSE_FINDINGS_SUMMARY_MAX_CODES,
  type E4QualityAttachmentRest,
  type E4QualityAttachmentSse,
  type E4QualityFindingsSummary,
  type E4QualityWireError,
  type E4QualityWireRest,
  type E4QualityWireSse,
} from "./types.js";

const SEVERITY_RANK: Record<E4Severity, number> = {
  info: 0,
  warning: 1,
  degraded: 2,
  blocking: 3,
};

export function sanitizeE4QualityWireError(
  code: string,
  message: string,
  paths?: string[],
): E4QualityWireError {
  const safeCode = String(code || "E4_QUALITY_ATTACH_FAILED")
    .replace(/[^\w.-]/g, "_")
    .slice(0, 80);
  const safeMessage = String(message || "quality attachment failed")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/api[_-]?key[=:]\s*\S+/gi, "api_key=[redacted]")
    .slice(0, 240);
  const safePaths = (paths ?? [])
    .map((p) => String(p).slice(0, 80))
    .filter(Boolean)
    .slice(0, 8);
  return {
    code: safeCode,
    message: safeMessage,
    ...(safePaths.length ? { paths: safePaths } : {}),
  };
}

/** Strip consumerDecisions for 4D wire (owner decision). */
export function toE4QualityWireRest(quality: E4QualityResult): E4QualityWireRest {
  const { consumerDecisions: _drop, ...rest } = quality;
  void _drop;
  return {
    ...rest,
    placesOrders: false,
    acceptsForExecution: false,
    analyticalConfidenceIsNotWinProbability: true,
  };
}

export function buildFindingsSummary(
  quality: E4QualityResult,
  maxCodes: number = E4_SSE_FINDINGS_SUMMARY_MAX_CODES,
): E4QualityFindingsSummary {
  const findings = quality.findings ?? [];
  const codes: string[] = [];
  const seen = new Set<string>();
  let topSeverity: E4Severity | null = null;
  for (const f of findings) {
    const code = String(f.code || "").trim();
    if (code && !seen.has(code) && codes.length < maxCodes) {
      seen.add(code);
      codes.push(code);
    }
    if (
      topSeverity == null ||
      SEVERITY_RANK[f.severity] > SEVERITY_RANK[topSeverity]
    ) {
      topSeverity = f.severity;
    }
  }
  return {
    count: findings.length,
    codes,
    topSeverity,
    truncated: findings.length > codes.length || seen.size > maxCodes,
  };
}

export function toE4QualityWireSse(quality: E4QualityResult): E4QualityWireSse {
  return {
    contractId: quality.contractId,
    schemaVersion: quality.schemaVersion,
    ruleVersion: quality.ruleVersion,
    qualityId: quality.qualityId,
    dataKind: quality.dataKind,
    symbol: quality.symbol,
    timeframe: quality.timeframe,
    sourceId: quality.sourceId,
    evaluatedAt: quality.evaluatedAt,
    evaluatedAtMs: quality.evaluatedAtMs,
    qualityStatus: quality.qualityStatus,
    severity: quality.severity,
    findingsSummary: buildFindingsSummary(quality),
    freshness: quality.freshness,
    completeness: quality.completeness,
    integrity: quality.integrity,
    lineage: quality.lineage,
    recoveryState: quality.recoveryState,
    placesOrders: false,
    acceptsForExecution: false,
    analyticalConfidenceIsNotWinProbability: true,
  };
}

export function attachmentFailureRest(
  code: string,
  message: string,
  paths?: string[],
): E4QualityAttachmentRest {
  return {
    e4Quality: null,
    e4QualityError: sanitizeE4QualityWireError(code, message, paths),
  };
}

export function attachmentFailureSse(
  code: string,
  message: string,
  paths?: string[],
): E4QualityAttachmentSse {
  return {
    e4Quality: null,
    e4QualityError: sanitizeE4QualityWireError(code, message, paths),
  };
}

export function attachmentSuccessRest(quality: E4QualityResult): E4QualityAttachmentRest {
  const validated = validateE4QualityResult(quality);
  if (!validated.ok) {
    return attachmentFailureRest(
      "E4_QUALITY_INVALID",
      "quality failed contract validation before wire",
      validated.issues.map((i) => i.path),
    );
  }
  if (
    quality.placesOrders !== false ||
    quality.acceptsForExecution !== false ||
    quality.analyticalConfidenceIsNotWinProbability !== true
  ) {
    return attachmentFailureRest(
      "E4_QUALITY_SAFETY",
      "quality safety invariants failed before wire",
    );
  }
  void E4_SAFETY;
  return { e4Quality: toE4QualityWireRest(quality), e4QualityError: null };
}

export function attachmentSuccessSse(quality: E4QualityResult): E4QualityAttachmentSse {
  const rest = attachmentSuccessRest(quality);
  if (!rest.e4Quality) {
    return { e4Quality: null, e4QualityError: rest.e4QualityError };
  }
  return { e4Quality: toE4QualityWireSse(quality), e4QualityError: null };
}
