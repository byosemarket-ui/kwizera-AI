/**
 * Charts-facing Phase 3 interface.
 * Charts must not import individual MIF engines — use this bridge only.
 *
 * Engine 4E — policy enforcement gate (default OFF) before new orchestration.
 * Shadow remains observational and never independently authorizes work.
 */
import type { HfmAnalysisMultiTfSnapshot } from "../../analysis/types.js";
import {
  gateChartsIntelligenceOrchestration,
  type E4PolicyWire,
  type E4ShadowEnforceCompare,
} from "../../engine4/enforce/index.js";
import {
  MIF_ORCHESTRATION_CONTRACT_ID,
  MIF_ORCHESTRATION_CONTRACT_VERSION,
  MIF_ORCHESTRATION_DEADLINE_MS,
  MIF_ORCHESTRATION_PRIMARY_TIMEFRAME,
  MIF_ORCHESTRATION_TF_PACK,
} from "./contracts.js";
import { runHfmIntelligenceOrchestration } from "./run-orchestration.js";
import type { MifOrchestrationResult } from "./types.js";

export interface HfmChartsIntelligenceRequest {
  snapshot: HfmAnalysisMultiTfSnapshot;
  correlationId?: string | null;
  deadlineMs?: number;
}

/**
 * Tip labels for the enforcement gate. Reads candles already on the snapshot.
 * A live forming tip is excluded when closed historical bars remain.
 * Pure-forming series stay FORMING and cannot authorize closed confirmation.
 */
function tipStatesForEnforcement(
  snap: HfmAnalysisMultiTfSnapshot,
  pack: readonly string[],
): Record<string, string> {
  const tips: Record<string, string> = {};
  for (const tfRaw of pack) {
    const tf = String(tfRaw).trim().toUpperCase();
    const ds = snap.timeframes?.[tf] ?? snap.timeframes?.[tfRaw];
    if (!ds || ((ds.historical?.length ?? 0) === 0 && !ds.current)) {
      tips[tf] = "MISSING";
      continue;
    }
    const historical = ds.historical ?? [];
    const closedCount = historical.filter((c) => !c.isCurrent).length;
    const formingPresent = Boolean(ds.current) || historical.some((c) => c.isCurrent);
    if (closedCount > 0) {
      if (ds.freshness && /stale/i.test(String(ds.freshness))) {
        tips[tf] = "STALE";
      } else {
        tips[tf] = "CLOSED";
      }
      continue;
    }
    if (formingPresent) {
      tips[tf] = "FORMING";
      continue;
    }
    if (ds.freshness && /stale/i.test(String(ds.freshness))) {
      tips[tf] = "STALE";
      continue;
    }
    tips[tf] = "CLOSED";
  }
  return tips;
}

function attachPolicyFields(
  result: MifOrchestrationResult,
  wire: E4PolicyWire,
  shadowCompare: E4ShadowEnforceCompare | null,
  extraWarnings: string[] = [],
): MifOrchestrationResult {
  return {
    ...result,
    e4Policy: wire,
    e4ShadowCompare: shadowCompare,
    warnings: [...result.warnings, ...extraWarnings],
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalOrchestrationOnly: true,
    notExecutable: true,
  };
}

/**
 * Clean Charts → MIF orchestration entry.
 * Fail-open when enforcement is disabled (legacy).
 * When enforcement is enabled, denied capabilities skip new work.
 */
export async function runChartsIntelligenceOrchestration(
  input: HfmChartsIntelligenceRequest,
): Promise<MifOrchestrationResult> {
  const snap = input.snapshot;
  const gate = gateChartsIntelligenceOrchestration({
    snapshot: snap,
    requiredTimeframes: MIF_ORCHESTRATION_TF_PACK,
    primaryTimeframe: snap.chartTimeframeAtStart ?? MIF_ORCHESTRATION_PRIMARY_TIMEFRAME,
    tipStates: tipStatesForEnforcement(snap, MIF_ORCHESTRATION_TF_PACK),
  });

  const shadowWarnings: string[] = [];
  if (gate.shadowDiagnostic) shadowWarnings.push(gate.shadowDiagnostic);
  if (gate.shadowCompare) {
    shadowWarnings.push(`e4enforceCompare:${gate.shadowCompare}`);
  }
  shadowWarnings.push(
    `e4enforce:${gate.wire.enforcementMode}:decision=${gate.decision}:allowed=${gate.allowed}:active=${gate.wire.enforcementActive}`,
  );
  shadowWarnings.push(`e4formation:${gate.candleFormation ?? "unknown"}`);

  if (!gate.allowed) {
    return {
      contractId: MIF_ORCHESTRATION_CONTRACT_ID,
      contractVersion: MIF_ORCHESTRATION_CONTRACT_VERSION,
      correlationId:
        String(input.correlationId || snap.snapshotId || "").trim() || snap.snapshotId,
      snapshotId: snap.snapshotId,
      snapshotHash: snap.snapshotHash,
      hashVersion: snap.hashVersion,
      snapshotIdSourceVerified: Boolean(snap.snapshotId && snap.snapshotHash),
      providerId: "HFM_MT5",
      providerSymbol: String(snap.symbol || "").trim().toUpperCase(),
      timeframePack: MIF_ORCHESTRATION_TF_PACK,
      candleTipStates: {},
      mifRequestId: null,
      mifRunId: null,
      evidencePackageId: null,
      evidencePackage: null,
      scenarioPackage: null,
      scenarioPackageId: null,
      directionalFusion: null,
      odPersistence: null,
      orchestrationStatus: "SKIPPED",
      completeness: {
        expectedTimeframes: [...MIF_ORCHESTRATION_TF_PACK],
        presentTimeframes: [],
        missingTimeframes: [...MIF_ORCHESTRATION_TF_PACK],
        enginesCompleted: [],
        enginesSkipped: [
          "pipeline",
          "ranking",
          "probability",
          "evidence_assembly",
          "scenario_intelligence",
        ],
        rankingIncluded: false,
        probabilityIncluded: false,
        scenarioIncluded: false,
        evidenceItemCount: 0,
        evidenceTrustedComplete: false,
        notes: ["E4_POLICY_ENFORCEMENT_DENIED", ...gate.wire.reasonCodes],
      },
      warnings: [
        ...shadowWarnings,
        `E4_POLICY_BLOCK:${gate.decision}:${gate.wire.reasonCodes.join(",")}`,
      ],
      failureReason: gate.wire.userExplanation,
      timingsMs: {
        validateMs: 0,
        seriesAdaptMs: 0,
        pipelineMs: 0,
        assembleMs: 0,
        persistMs: 0,
        totalMs: 0,
      },
      capturedAt: snap.capturedAt ?? new Date().toISOString(),
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalOrchestrationOnly: true,
      notExecutable: true,
      e4Policy: gate.wire,
      e4ShadowCompare: gate.shadowCompare,
    };
  }

  const result = await runHfmIntelligenceOrchestration({
    snapshot: input.snapshot,
    correlationId: input.correlationId,
    timeframePack: MIF_ORCHESTRATION_TF_PACK,
    deadlineMs: input.deadlineMs ?? MIF_ORCHESTRATION_DEADLINE_MS,
  });

  return attachPolicyFields(result, gate.wire, gate.shadowCompare, shadowWarnings);
}
