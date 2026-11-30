/**
 * Engine 4 — pure rollup helpers (Phase 4B.1).
 * Precedence: INVALID > UNAVAILABLE > INCOMPLETE > STALE > DEGRADED > VALID
 */
import {
  E4_SEVERITIES,
  E4_STATUS_PRECEDENCE,
  type E4QualityFinding,
  type E4QualityStatus,
  type E4Severity,
} from "./types.js";

export function severityRank(severity: E4Severity): number {
  return E4_SEVERITIES.indexOf(severity);
}

export function statusRank(status: E4QualityStatus): number {
  const idx = E4_STATUS_PRECEDENCE.indexOf(status);
  return idx < 0 ? E4_STATUS_PRECEDENCE.length : idx;
}

/** Lower rank index = higher precedence. Empty findings ⇒ VALID. */
export function deriveQualityStatusFromFindings(
  findings: readonly E4QualityFinding[],
): E4QualityStatus {
  if (!findings.length) return "VALID";
  let best: E4QualityStatus = "VALID";
  let bestRank = statusRank("VALID");
  for (const f of findings) {
    const r = statusRank(f.statusContribution);
    if (r < bestRank) {
      best = f.statusContribution;
      bestRank = r;
    }
  }
  return best;
}

/** Max severity among findings; info when empty. */
export function deriveSeverityFromFindings(
  findings: readonly E4QualityFinding[],
): E4Severity {
  if (!findings.length) return "info";
  let best: E4Severity = "info";
  let bestRank = severityRank("info");
  for (const f of findings) {
    const r = severityRank(f.severity);
    if (r > bestRank) {
      best = f.severity;
      bestRank = r;
    }
  }
  return best;
}
