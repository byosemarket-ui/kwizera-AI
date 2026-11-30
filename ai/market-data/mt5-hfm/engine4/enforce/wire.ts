/**
 * Engine 4E — e4Policy wire projection.
 */
import type { E4ConsumerPolicyResult, E4PolicyDecision, E4QualityStatus } from "../types.js";
import type { E4EnforcementMode } from "./flag.js";
import type { E4PolicyWire } from "./types.js";

export function toE4PolicyWire(input: {
  policy: E4ConsumerPolicyResult | null;
  decision: E4PolicyDecision;
  qualityStatus?: E4QualityStatus | null;
  qualityId?: string | null;
  reasonCodes?: readonly string[];
  userExplanation?: string;
  consumer?: string;
  enforcementMode: E4EnforcementMode;
  enforcementActive: boolean;
}): E4PolicyWire {
  const p = input.policy;
  return {
    decision: input.decision,
    displayAction: p?.displayAction ?? (input.decision === "BLOCKED" ? "NONE" : "DISPLAY"),
    reasonCodes: [...(input.reasonCodes ?? p?.reasonCodes ?? [])],
    permittedCapabilities: [...(p?.permittedCapabilities ?? [])],
    qualityId: input.qualityId ?? p?.qualityId ?? null,
    userExplanation:
      input.userExplanation ??
      p?.userExplanation ??
      `Engine 4 policy ${input.decision}`,
    consumer: input.consumer ?? p?.consumer ?? "unknown",
    inputQualityStatus: input.qualityStatus ?? p?.inputQualityStatus ?? null,
    enforcementMode: input.enforcementMode,
    enforcementActive: input.enforcementActive,
    placesOrders: false,
    acceptsForExecution: false,
    analyticalConfidenceIsNotWinProbability: true,
  };
}
