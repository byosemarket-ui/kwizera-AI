/**
 * Engine 4E — shared fail-closed capability enforcement.
 * Reuses evaluateE4ConsumerPolicy; does not invent a second matrix.
 */
import { E4_SAFETY } from "../contracts.js";
import { evaluateE4ConsumerPolicy } from "../consumer-policy.js";
import { checkE4QualityIdentity, checkE4QualityReusable } from "../quality-reuse.js";
import { validateE4QualityResult } from "../validate-contract.js";
import type {
  E4Capability,
  E4CandleFormationState,
  E4ConsumerId,
  E4Phase2ApprovalContext,
  E4PolicyDecision,
  E4QualityResult,
} from "../types.js";
import { resolveE4AndMifNativeDecision } from "./conflict.js";
import { getE4PolicyEnforcementMode } from "./flag.js";
import type { E4EnforceOutcome, E4ShadowEnforceCompare } from "./types.js";
import { toE4PolicyWire } from "./wire.js";

function compareShadowDecision(
  enforced: E4PolicyDecision,
  shadowDecision: string | null | undefined,
): E4ShadowEnforceCompare {
  if (shadowDecision == null || !String(shadowDecision).trim()) return "NOT_COMPARABLE";
  const s = String(shadowDecision).trim().toUpperCase();
  if (!["NORMAL", "RESTRICTED", "DISPLAY_ONLY", "BLOCKED"].includes(s)) {
    return "NOT_COMPARABLE";
  }
  return s === enforced ? "MATCH" : "DIFFERENT";
}

function capabilityAllowed(
  policyDecision: E4PolicyDecision,
  permitted: readonly string[],
  capability: string,
): boolean {
  if (policyDecision === "BLOCKED") return false;
  if (policyDecision === "DISPLAY_ONLY") {
    // Display-only: only display/existing capabilities.
    return (
      capability.includes("display") ||
      capability.endsWith("_display_existing") ||
      capability === "market_watch_display" ||
      capability === "historical_chart_display"
    );
  }
  return permitted.includes(capability);
}

export interface RequireE4CapabilityInput {
  quality: E4QualityResult | null | undefined;
  consumer: E4ConsumerId | string;
  capability: E4Capability | string;
  /** Expected identity — mismatch fails closed when enforcement enabled. */
  expectedSymbol?: string | null;
  expectedSourceId?: string | null;
  expectedTimeframe?: string | null;
  expectedQuoteVersionId?: string | null;
  expectedSnapshotHash?: string | null;
  expectedCandleRevisionId?: string | null;
  phase2Approval?: E4Phase2ApprovalContext | null;
  candleFormation?: E4CandleFormationState | null;
  /** Legacy MIF status for more-restrictive conflict resolution. */
  mifNativeStatus?: string | null;
  /** Optional shadow policy decision for MATCH/DIFFERENT compare. */
  shadowPolicyDecision?: string | null;
  /** Max age for reuse checks; omit to skip age gate. */
  maxQualityAgeMs?: number;
  nowMs?: number;
  evaluatedAtMs?: number;
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
}

/**
 * Evaluate consumer policy and decide whether `capability` is permitted.
 *
 * When enforcement is DISABLED: always `allowed: true` for capability gate purposes,
 * but still returns evaluated policy wire with enforcementActive=false
 * (never claims enforcement is active).
 *
 * When ENABLED or ERROR: missing/invalid quality, identity mismatch, or denied
 * capability ⇒ allowed=false (fail-closed). ERROR mode never permits new work.
 */
export function requireE4Capability(
  input: RequireE4CapabilityInput,
): E4EnforceOutcome {
  const mode = getE4PolicyEnforcementMode(input.env);
  const enforcementActive = mode === "ENFORCEMENT_ENABLED";
  const capability = String(input.capability || "").trim() || "unknown";
  const consumer = String(input.consumer || "").trim() || "unknown";

  const fail = (
    decision: E4PolicyDecision,
    reasonCodes: string[],
    userExplanation: string,
    errors: Array<{ path: string; message: string }>,
    extras?: { shadowCompare?: E4ShadowEnforceCompare | null; mifConflictApplied?: boolean },
  ): E4EnforceOutcome => {
    const allowed = mode === "ENFORCEMENT_DISABLED";
    // Active means the flag is enabled. A refusal is `allowed: false`, not "enforcement off".
    // ERROR and DISABLED stay inactive so the three modes remain distinguishable.
    const reportedActive = mode === "ENFORCEMENT_ENABLED";
    return {
      ok: false,
      allowed,
      capability,
      decision,
      wire: toE4PolicyWire({
        policy: null,
        decision,
        reasonCodes,
        userExplanation,
        consumer,
        enforcementMode: mode,
        enforcementActive: reportedActive,
      }),
      enforcementMode: mode,
      enforcementActive: reportedActive,
      reasonCodes,
      userExplanation,
      errors,
      shadowCompare: extras?.shadowCompare ?? null,
      mifConflictApplied: extras?.mifConflictApplied ?? false,
      placesOrders: false,
      acceptsForExecution: false,
      analyticalConfidenceIsNotWinProbability: true,
    };
  };

  if (mode === "ENFORCEMENT_ERROR") {
    return fail(
      "BLOCKED",
      ["E4_ENFORCEMENT_FLAG_INVALID"],
      "Engine 4 enforcement flag unreadable — fail-closed",
      [{ path: "enforcementFlag", message: "invalid KWIZERA_E4_POLICY_ENFORCEMENT value" }],
    );
  }

  if (input.quality == null) {
    const outcome = fail(
      "BLOCKED",
      ["E4_QUALITY_MISSING"],
      "Engine 4 quality missing — cannot authorize new analytical work",
      [{ path: "quality", message: "quality required" }],
    );
    if (mode === "ENFORCEMENT_DISABLED") {
      return {
        ...outcome,
        ok: false,
        allowed: true,
        userExplanation:
          "Enforcement disabled — quality missing recorded; legacy path may continue",
        wire: {
          ...outcome.wire,
          enforcementMode: mode,
          enforcementActive: false,
          userExplanation:
            "Enforcement disabled — quality missing recorded; legacy path may continue",
        },
      };
    }
    return outcome;
  }

  const shape = validateE4QualityResult(input.quality);
  if (!shape.ok) {
    const outcome = fail(
      "BLOCKED",
      ["E4_QUALITY_INVALID"],
      "Engine 4 quality failed contract validation",
      shape.issues.map((i) => ({ path: `quality.${i.path}`, message: i.message })),
    );
    if (mode === "ENFORCEMENT_DISABLED") {
      return { ...outcome, allowed: true };
    }
    return outcome;
  }

  const quality = input.quality;

  if (
    quality.placesOrders !== false ||
    quality.acceptsForExecution !== false ||
    quality.analyticalConfidenceIsNotWinProbability !== true
  ) {
    return fail(
      "BLOCKED",
      ["E4_QUALITY_SAFETY"],
      "Engine 4 quality safety invariants failed",
      [{ path: "quality.safety", message: "safety invariants violated" }],
    );
  }

  const id = checkE4QualityIdentity({
    quality,
    expectedSymbol: input.expectedSymbol,
    expectedSourceId: input.expectedSourceId,
    expectedTimeframe: input.expectedTimeframe,
    expectedQuoteVersionId: input.expectedQuoteVersionId,
    expectedSnapshotHash: input.expectedSnapshotHash,
    expectedCandleRevisionId: input.expectedCandleRevisionId,
  });
  if (!id.reusable) {
    const outcome = fail(
      "BLOCKED",
      ["E4_QUALITY_IDENTITY_MISMATCH", ...id.reasons.map((r) => `ID_${r}`)],
      `Engine 4 quality identity mismatch: ${id.reasons.join(",")}`,
      id.reasons.map((r) => ({ path: "identity", message: r })),
    );
    if (mode === "ENFORCEMENT_DISABLED") return { ...outcome, allowed: true };
    return outcome;
  }

  if (input.maxQualityAgeMs != null) {
    const reuse = checkE4QualityReusable({
      quality,
      nowMs: input.nowMs ?? Date.now(),
      maxQualityAgeMs: input.maxQualityAgeMs,
      expectedSymbol: input.expectedSymbol,
      expectedSourceId: input.expectedSourceId,
      expectedTimeframe: input.expectedTimeframe,
      expectedQuoteVersionId: input.expectedQuoteVersionId,
      expectedSnapshotHash: input.expectedSnapshotHash,
      requireLineageIdentities: true,
    });
    if (!reuse.reusable) {
      const outcome = fail(
        "BLOCKED",
        ["E4_QUALITY_STALE_OR_UNREUSABLE", ...reuse.reasons.map((r) => `REUSE_${r}`)],
        `Engine 4 quality not reusable: ${reuse.reasons.join(",")}`,
        reuse.reasons.map((r) => ({ path: "reuse", message: r })),
      );
      if (mode === "ENFORCEMENT_DISABLED") return { ...outcome, allowed: true };
      return outcome;
    }
  }

  const evaluated = evaluateE4ConsumerPolicy({
    quality,
    consumer,
    phase2Approval: input.phase2Approval,
    candleFormation: input.candleFormation,
    evaluatedAtMs: input.evaluatedAtMs,
  });

  if (!evaluated.ok) {
    const outcome = fail(
      "BLOCKED",
      ["E4_POLICY_EVAL_FAILED"],
      "Engine 4 consumer policy evaluation failed",
      evaluated.errors,
    );
    if (mode === "ENFORCEMENT_DISABLED") return { ...outcome, allowed: true };
    return outcome;
  }

  let decision = evaluated.result.decision;
  let reasonCodes = [...evaluated.result.reasonCodes];
  let mifConflictApplied = false;
  let userExplanation = evaluated.result.userExplanation;

  if (input.mifNativeStatus != null && String(input.mifNativeStatus).trim()) {
    const resolved = resolveE4AndMifNativeDecision({
      e4Decision: decision,
      mifNativeStatus: input.mifNativeStatus,
    });
    decision = resolved.decision;
    mifConflictApplied = resolved.conflictApplied;
    if (resolved.reasonCodes.length) {
      reasonCodes = [...reasonCodes, ...resolved.reasonCodes];
      userExplanation = `${userExplanation}; MIF/E4 resolved to ${decision}`;
    }
  }

  // Forming tips deny only closed-confirmation claims. Live analytical caps may
  // proceed under VALID quality, but must not treat the tip as closed confirmation.
  // Unknown formation remains fail-closed for analytical caps.
  const closedConfirmationCaps = new Set([
    "new_confirmed_analysis",
    "new_scenario_generation",
    "new_order_decision",
  ]);
  const analyticalCaps = new Set([
    ...closedConfirmationCaps,
    "new_orchestration",
    "mif_normal",
    "charts_intelligence_normal",
    "openai_analysis",
  ]);
  let formingDeniesCapability = false;
  if (input.candleFormation === "forming") {
    reasonCodes = [...reasonCodes, "E4_FORMING_CANDLE_OBSERVED"];
    if (closedConfirmationCaps.has(capability)) {
      if (decision === "NORMAL") decision = "RESTRICTED";
      reasonCodes = [...reasonCodes, "E4_FORMING_CANDLE_NOT_CLOSED_CONFIRMATION"];
      userExplanation = `${userExplanation}; forming candle cannot authorize closed-candle claims`;
      formingDeniesCapability = true;
    } else {
      userExplanation = `${userExplanation}; forming tip observed (live observation, not closed confirmation)`;
    }
  }
  if (input.candleFormation === "unknown" && analyticalCaps.has(capability)) {
    if (enforcementActive) {
      if (decision === "NORMAL") decision = "BLOCKED";
      reasonCodes = [...reasonCodes, "E4_CANDLE_FORMATION_UNKNOWN"];
      userExplanation = `${userExplanation}; unknown candle formation — fail-closed for closed-candle claims`;
      formingDeniesCapability = true;
    }
  }

  const permitted = evaluated.result.permittedCapabilities;
  let allowedByCapability = capabilityAllowed(decision, permitted, capability);
  if (formingDeniesCapability) {
    allowedByCapability = false;
  }
  // After MIF conflict / decision downgrade, re-check against resolved decision.
  if (mifConflictApplied || decision !== evaluated.result.decision) {
    allowedByCapability = capabilityAllowed(decision, permitted, capability);
    if (formingDeniesCapability) allowedByCapability = false;
    if (decision === "BLOCKED") allowedByCapability = false;
    if (decision === "RESTRICTED" && capability === "mif_normal") allowedByCapability = false;
    if (decision === "RESTRICTED" && capability === "charts_intelligence_normal") {
      allowedByCapability = false;
    }
    if (decision === "RESTRICTED" && capability === "new_orchestration") {
      allowedByCapability = false;
    }
    if (decision === "DISPLAY_ONLY" && !capability.includes("display")) {
      allowedByCapability = false;
    }
  }

  const shadowCompare = compareShadowDecision(decision, input.shadowPolicyDecision);

  const wire = toE4PolicyWire({
    policy: evaluated.result,
    decision,
    qualityStatus: quality.qualityStatus,
    qualityId: quality.qualityId,
    reasonCodes,
    userExplanation,
    consumer,
    enforcementMode: mode,
    enforcementActive,
  });

  // When enforcement disabled: never block; never claim active enforcement.
  const allowed =
    mode === "ENFORCEMENT_DISABLED" ? true : allowedByCapability;

  if (!allowedByCapability) {
    reasonCodes = [...reasonCodes, "E4_CAPABILITY_DENIED", `CAP_${capability}`];
  }

  void E4_SAFETY;

  return {
    ok: true,
    allowed,
    capability,
    decision,
    policy: evaluated.result,
    quality,
    wire: {
      ...wire,
      reasonCodes,
      enforcementActive,
      enforcementMode: mode,
    },
    enforcementMode: mode,
    enforcementActive,
    reasonCodes,
    userExplanation,
    shadowCompare,
    mifConflictApplied,
    placesOrders: false,
    acceptsForExecution: false,
    analyticalConfidenceIsNotWinProbability: true,
  };
}
