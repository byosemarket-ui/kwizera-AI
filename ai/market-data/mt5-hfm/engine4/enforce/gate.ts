/**
 * Engine 4E — Charts Intelligence / MIF orchestration enforcement gates.
 * Fail-closed when enforcement enabled; observational wire when disabled.
 */
import type { HfmAnalysisMultiTfSnapshot } from "../../analysis/types.js";
import { runChartsIntelligenceE4Shadow } from "../shadow/charts-intelligence.js";
import { runMifOrchestrationE4Shadow } from "../shadow/mif-orchestration.js";
import type { E4Capability, E4ConsumerId, E4PolicyDecision } from "../types.js";
import { buildEnforcementQualityFromAnalysisSnapshot } from "./quality-from-snapshot.js";
import { requireE4Capability } from "./require-capability.js";
import type { E4EnforceOutcome, E4PolicyWire, E4ShadowEnforceCompare } from "./types.js";
import { toE4PolicyWire } from "./wire.js";
import { getE4PolicyEnforcementMode } from "./flag.js";

export interface E4GateResult {
  /** Whether new analytical work for the requested capability may proceed. */
  allowed: boolean;
  decision: E4PolicyDecision;
  wire: E4PolicyWire;
  outcome: E4EnforceOutcome;
  shadowCompare: E4ShadowEnforceCompare | null;
  shadowDiagnostic: string | null;
  qualityId: string | null;
  candleFormation: string | null;
  rolledStatus: string | null;
  placesOrders: false;
  acceptsForExecution: false;
  analyticalConfidenceIsNotWinProbability: true;
}

function blockedGate(
  consumer: E4ConsumerId | string,
  reasonCodes: string[],
  userExplanation: string,
): E4GateResult {
  const mode = getE4PolicyEnforcementMode();
  const enforcementActive = mode === "ENFORCEMENT_ENABLED";
  const wire = toE4PolicyWire({
    policy: null,
    decision: "BLOCKED",
    reasonCodes,
    userExplanation,
    consumer,
    enforcementMode: mode,
    enforcementActive: false,
  });
  const allowed = mode === "ENFORCEMENT_DISABLED";
  const outcome: E4EnforceOutcome = {
    ok: false,
    allowed,
    capability: "new_orchestration",
    decision: "BLOCKED",
    wire,
    enforcementMode: mode,
    enforcementActive: false,
    reasonCodes,
    userExplanation,
    errors: reasonCodes.map((c) => ({ path: "gate", message: c })),
    shadowCompare: null,
    mifConflictApplied: false,
    placesOrders: false,
    acceptsForExecution: false,
    analyticalConfidenceIsNotWinProbability: true,
  };
  return {
    allowed,
    decision: "BLOCKED",
    wire,
    outcome,
    shadowCompare: null,
    shadowDiagnostic: null,
    qualityId: null,
    candleFormation: null,
    rolledStatus: null,
    placesOrders: false,
    acceptsForExecution: false,
    analyticalConfidenceIsNotWinProbability: true,
  };
}

function runGate(input: {
  snapshot: HfmAnalysisMultiTfSnapshot;
  requiredTimeframes: readonly string[];
  primaryTimeframe?: string | null;
  tipStates?: Readonly<Record<string, string>> | null;
  consumer: E4ConsumerId;
  capability: E4Capability | string;
  mifNativeStatus?: string | null;
  sourceIdPrefix: string;
  runShadow: (args: {
    qualityDecisionHint: E4PolicyDecision | null;
  }) => { diagnostic: string; policyDecision: string | null };
}): E4GateResult {
  const built = buildEnforcementQualityFromAnalysisSnapshot({
    snapshot: input.snapshot,
    requiredTimeframes: input.requiredTimeframes,
    primaryTimeframe: input.primaryTimeframe,
    tipStates: input.tipStates,
    sourceIdPrefix: input.sourceIdPrefix,
  });

  if (!built.ok) {
    const gate = blockedGate(input.consumer, ["E4_QUALITY_BUILD_FAILED"], "Failed to build enforcement quality");
    // Still run shadow observationally when possible.
    return gate;
  }

  const dq = input.snapshot.dataQuality;
  const quote = input.snapshot.quote as { quoteVersionId?: string | null } | null | undefined;

  // Shadow first (observational) so we can compare.
  let shadowDiagnostic: string | null = null;
  let shadowPolicyDecision: string | null = null;
  try {
    const shadow = input.runShadow({ qualityDecisionHint: null });
    shadowDiagnostic = shadow.diagnostic;
    shadowPolicyDecision = shadow.policyDecision;
  } catch (err) {
    shadowDiagnostic = `e4shadow:ERROR:${err instanceof Error ? err.message : String(err)}`;
  }

  const outcome = requireE4Capability({
    quality: built.quality,
    consumer: input.consumer,
    capability: input.capability,
    expectedSymbol: input.snapshot.symbol,
    expectedSourceId: built.adapterSourceId,
    expectedTimeframe: built.primaryTimeframe,
    expectedQuoteVersionId: quote?.quoteVersionId ?? null,
    expectedSnapshotHash: input.snapshot.snapshotHash ?? null,
    phase2Approval: {
      approvedForAiReasoning: dq?.approvedForAiReasoning === true,
      approvedForAiReason: dq?.policyNote ?? null,
      phase2Status: dq?.status ?? null,
    },
    candleFormation: built.candleFormation,
    mifNativeStatus: input.mifNativeStatus,
    shadowPolicyDecision,
  });

  return {
    allowed: outcome.allowed,
    decision: outcome.decision,
    wire: outcome.wire,
    outcome,
    shadowCompare: outcome.shadowCompare,
    shadowDiagnostic,
    qualityId: built.quality.qualityId,
    candleFormation: built.candleFormation,
    rolledStatus: built.rolledStatus,
    placesOrders: false,
    acceptsForExecution: false,
    analyticalConfidenceIsNotWinProbability: true,
  };
}

/**
 * Gate Charts Intelligence new orchestration (capability: new_orchestration).
 */
export function gateChartsIntelligenceOrchestration(input: {
  snapshot: HfmAnalysisMultiTfSnapshot;
  requiredTimeframes: readonly string[];
  primaryTimeframe?: string | null;
  tipStates?: Readonly<Record<string, string>> | null;
}): E4GateResult {
  const snap = input.snapshot;
  const dq = snap.dataQuality;
  return runGate({
    snapshot: snap,
    requiredTimeframes: input.requiredTimeframes,
    primaryTimeframe: input.primaryTimeframe ?? snap.chartTimeframeAtStart,
    tipStates: input.tipStates,
    consumer: "charts_intelligence",
    capability: "new_orchestration",
    mifNativeStatus: dq?.status ?? null,
    sourceIdPrefix: "e4-ci-enforce",
    runShadow: () => {
      const shadow = runChartsIntelligenceE4Shadow({
        symbol: snap.symbol,
        sourceId: `charts-enforce:${snap.snapshotId}`,
        timeframe: snap.chartTimeframeAtStart ?? null,
        snapshotId: snap.snapshotId,
        snapshotHash: snap.snapshotHash,
        phase2: {
          status: dq?.status ?? null,
          errors: dq?.errors ?? [],
          warnings: dq?.warnings ?? [],
          approvedForAiReasoning: dq?.approvedForAiReasoning ?? false,
          policyNote: dq?.policyNote ?? null,
        },
        legacyStatus: dq?.status ?? null,
        legacyNotes: [
          "shadowDoesNotAuthorizeOrBlock=true",
          "engine4eGateCompare=true",
        ],
      });
      return {
        diagnostic: shadow.diagnostic,
        policyDecision: shadow.record?.policyDecision ?? null,
      };
    },
  });
}

/**
 * Gate MIF orchestration new analytical work (capability: mif_normal).
 * Also covers ranking / probability-related paths that consume the same evidence.
 */
export function gateMifOrchestration(input: {
  snapshot: HfmAnalysisMultiTfSnapshot;
  requiredTimeframes: readonly string[];
  primaryTimeframe?: string | null;
  tipStates?: Readonly<Record<string, string>> | null;
  mifNativeStatus?: string | null;
  capability?: E4Capability | string;
}): E4GateResult {
  const snap = input.snapshot;
  const dq = snap.dataQuality;
  const capability = input.capability ?? "mif_normal";
  return runGate({
    snapshot: snap,
    requiredTimeframes: input.requiredTimeframes,
    primaryTimeframe: input.primaryTimeframe ?? snap.chartTimeframeAtStart,
    tipStates: input.tipStates,
    consumer: "mif_orchestration",
    capability,
    mifNativeStatus: input.mifNativeStatus ?? dq?.status ?? null,
    sourceIdPrefix: "e4-mif-enforce",
    runShadow: () => {
      const shadow = runMifOrchestrationE4Shadow({
        symbol: snap.symbol,
        sourceId: `mif-enforce:${snap.snapshotId}`,
        timeframe: input.primaryTimeframe ?? snap.chartTimeframeAtStart ?? null,
        snapshotId: snap.snapshotId,
        snapshotHash: snap.snapshotHash,
        assessment: {
          status: input.mifNativeStatus ?? dq?.status ?? null,
          findings: (dq?.errors ?? []).map((e) => ({
            code: e.code,
            severity: e.severity ?? "warning",
            message: e.message,
          })),
          warningCodes: (dq?.warnings ?? []).map((w) => w.code).filter(Boolean) as string[],
          blockingCodes: (dq?.errors ?? []).map((e) => e.code).filter(Boolean) as string[],
          assessmentId: snap.snapshotId,
          inputIdentity: snap.snapshotHash,
          providerSymbol: snap.symbol,
        },
        legacyStatus: input.mifNativeStatus ?? dq?.status ?? null,
        legacyNotes: [
          "shadowDoesNotAuthorizeOrBlock=true",
          "engine4eGateCompare=true",
        ],
      });
      return {
        diagnostic: shadow.diagnostic,
        policyDecision: shadow.record?.policyDecision ?? null,
      };
    },
  });
}

/** Ranking path uses same MIF evidence — gate with mif_normal (or restricted). */
export function gateMifRankingPath(input: {
  snapshot: HfmAnalysisMultiTfSnapshot;
  requiredTimeframes: readonly string[];
  primaryTimeframe?: string | null;
  tipStates?: Readonly<Record<string, string>> | null;
  mifNativeStatus?: string | null;
}): E4GateResult {
  return gateMifOrchestration({ ...input, capability: "mif_normal" });
}

/** Probability-related analytical path — same evidence gate (never win-probability auth). */
export function gateMifProbabilityPath(input: {
  snapshot: HfmAnalysisMultiTfSnapshot;
  requiredTimeframes: readonly string[];
  primaryTimeframe?: string | null;
  tipStates?: Readonly<Record<string, string>> | null;
  mifNativeStatus?: string | null;
}): E4GateResult {
  return gateMifOrchestration({ ...input, capability: "mif_normal" });
}
