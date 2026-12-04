/**
 * MS-003 (Step 10 P1) — shared confirmed-anchor allow-list for HFM structure assessors.
 * Market Structure, Support/Resistance, and Liquidity must use the same gate policy.
 * Does not introduce a shared swing graph (MS-002 deferred).
 */
import type {
  MifAnalyticalQualityGateResult,
  MifAnalyticalQualityStatus,
} from "./assessment-quality-gate.js";

/** Statuses that may publish confirmed structural tip anchors / confirmed BOS-CHoCH. */
export const MIF_STRUCTURE_CONFIRMED_ANCHOR_STATUSES = [
  "VALID",
  "WARNING",
] as const satisfies readonly MifAnalyticalQualityStatus[];

export type StructureConfirmedAnchorGateOutcome =
  | { kind: "allow" }
  | { kind: "fail_closed"; status: "BLOCKED"; reason: string }
  | { kind: "withhold_confirmed"; status: "DEGRADED"; reason: string };

/**
 * Decide whether confirmed structural anchors may be published.
 * - VALID/WARNING → allow
 * - DEGRADED → withhold confirmed publication (exploratory not published as anchors)
 * - BLOCKED/MISSING/absent/disallowed → fail-closed BLOCKED
 */
export function resolveStructureConfirmedAnchorGate(
  gate: MifAnalyticalQualityGateResult,
): StructureConfirmedAnchorGateOutcome {
  if (!gate.present || gate.qualityStatus === "BLOCKED" || gate.qualityStatus === "MISSING") {
    return {
      kind: "fail_closed",
      status: "BLOCKED",
      reason: `quality gate ${gate.qualityStatus}`,
    };
  }
  if (gate.allowsConfirmedAnchors) {
    return { kind: "allow" };
  }
  if (gate.qualityStatus === "DEGRADED") {
    return {
      kind: "withhold_confirmed",
      status: "DEGRADED",
      reason:
        "confirmed structural anchors withheld: Step1 quality DEGRADED (allowsConfirmedAnchors=false)",
    };
  }
  // Unknown / unsupported / disallowed present statuses never enter confirmed path.
  return {
    kind: "fail_closed",
    status: "BLOCKED",
    reason: `quality gate disallows confirmed anchors (status=${gate.qualityStatus})`,
  };
}
