/**
 * Engine 4E — more-restrictive resolution between E4 and MIF-native decisions.
 */
import type { E4PolicyDecision } from "../types.js";

const DECISION_RANK: Record<E4PolicyDecision, number> = {
  BLOCKED: 0,
  DISPLAY_ONLY: 1,
  RESTRICTED: 2,
  NORMAL: 3,
};

export function decisionRestrictivenessRank(decision: E4PolicyDecision): number {
  return DECISION_RANK[decision] ?? 0;
}

/** Lower rank = more restrictive. */
export function pickMoreRestrictiveDecision(
  a: E4PolicyDecision,
  b: E4PolicyDecision,
): E4PolicyDecision {
  return decisionRestrictivenessRank(a) <= decisionRestrictivenessRank(b) ? a : b;
}

/**
 * Map legacy MIF dataQualityStatus / unified status labels to an E4-like policy decision.
 * Status-only mapping — does not invent feed outage evidence.
 */
export function mapMifNativeStatusToDecision(
  status: string | null | undefined,
): E4PolicyDecision {
  const s = String(status ?? "")
    .trim()
    .toUpperCase();
  if (!s) return "BLOCKED";
  if (s === "VALID" || s === "OK" || s === "NORMAL") return "NORMAL";
  if (s === "WARNING" || s === "DEGRADED" || s === "RESTRICTED") return "RESTRICTED";
  if (s === "STALE" || s === "DISPLAY_ONLY") return "DISPLAY_ONLY";
  if (
    s === "BLOCKED" ||
    s === "INVALID" ||
    s === "INCOMPLETE" ||
    s === "UNAVAILABLE" ||
    s === "MISSING" ||
    s === "FAILED"
  ) {
    return "BLOCKED";
  }
  // Unknown MIF status → fail-closed
  return "BLOCKED";
}

export function resolveE4AndMifNativeDecision(input: {
  e4Decision: E4PolicyDecision;
  mifNativeStatus?: string | null;
}): {
  decision: E4PolicyDecision;
  mifMapped: E4PolicyDecision;
  conflictApplied: boolean;
  reasonCodes: string[];
} {
  const mifMapped = mapMifNativeStatusToDecision(input.mifNativeStatus);
  const decision = pickMoreRestrictiveDecision(input.e4Decision, mifMapped);
  const conflictApplied = decision !== input.e4Decision || decision !== mifMapped
    ? input.e4Decision !== mifMapped
    : false;
  const reasonCodes: string[] = [];
  if (input.e4Decision !== mifMapped) {
    reasonCodes.push("E4_MIF_POLICY_CONFLICT");
    reasonCodes.push(`E4_DECISION_${input.e4Decision}`);
    reasonCodes.push(`MIF_NATIVE_MAPPED_${mifMapped}`);
    reasonCodes.push(`RESOLVED_${decision}`);
  }
  return { decision, mifMapped, conflictApplied, reasonCodes };
}
