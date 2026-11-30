/**
 * Engine 4E — enforcement + wire policy types.
 */
import type {
  E4Capability,
  E4ConsumerId,
  E4ConsumerPolicyResult,
  E4DisplayAction,
  E4PolicyDecision,
  E4QualityResult,
  E4QualityStatus,
} from "../types.js";
import type { E4EnforcementMode } from "./flag.js";

export const E4_POLICY_WIRE_DECISIONS = [
  "NORMAL",
  "RESTRICTED",
  "DISPLAY_ONLY",
  "BLOCKED",
] as const;

/** Additive REST/SSE policy projection (owner-approved 4E wire). */
export interface E4PolicyWire {
  decision: E4PolicyDecision;
  displayAction: E4DisplayAction;
  reasonCodes: string[];
  permittedCapabilities: string[];
  qualityId: string | null;
  userExplanation: string;
  consumer: E4ConsumerId | string;
  inputQualityStatus: E4QualityStatus | null;
  enforcementMode: E4EnforcementMode;
  /** True only when KWIZERA_E4_POLICY_ENFORCEMENT is explicitly enabled. */
  enforcementActive: boolean;
  placesOrders: false;
  acceptsForExecution: false;
  analyticalConfidenceIsNotWinProbability: true;
}

export type E4ShadowEnforceCompare = "MATCH" | "DIFFERENT" | "NOT_COMPARABLE";

export interface E4EnforceResult {
  ok: true;
  /** Whether new analytical work may proceed under the requested capability. */
  allowed: boolean;
  capability: E4Capability | string;
  decision: E4PolicyDecision;
  policy: E4ConsumerPolicyResult | null;
  quality: E4QualityResult | null;
  wire: E4PolicyWire;
  enforcementMode: E4EnforcementMode;
  enforcementActive: boolean;
  reasonCodes: string[];
  userExplanation: string;
  /** When a shadow decision was supplied for comparison. */
  shadowCompare: E4ShadowEnforceCompare | null;
  mifConflictApplied: boolean;
  placesOrders: false;
  acceptsForExecution: false;
  analyticalConfidenceIsNotWinProbability: true;
}

export interface E4EnforceFailure {
  ok: false;
  allowed: boolean;
  capability: E4Capability | string;
  decision: E4PolicyDecision;
  wire: E4PolicyWire;
  enforcementMode: E4EnforcementMode;
  enforcementActive: boolean;
  reasonCodes: string[];
  userExplanation: string;
  errors: Array<{ path: string; message: string }>;
  shadowCompare: E4ShadowEnforceCompare | null;
  mifConflictApplied: boolean;
  placesOrders: false;
  acceptsForExecution: false;
  analyticalConfidenceIsNotWinProbability: true;
}

export type E4EnforceOutcome = E4EnforceResult | E4EnforceFailure;
