/**
 * Engine 4E OpenAI gate. Additive to Phase 2: reasoning starts only when both allow it.
 * Does not call a model and does not replace Phase 2 approval.
 */
import { buildEnforcementQualityFromAnalysisSnapshot } from "../../engine4/enforce/quality-from-snapshot.js";
import { requireE4Capability } from "../../engine4/enforce/require-capability.js";
import type { E4EnforceOutcome } from "../../engine4/enforce/types.js";
import { HFM_REASONING_REQUIRED_TFS } from "./constants.js";
import type { HfmAnalysisContextResult } from "../types.js";

export interface OpenAiReasoningGate {
  allowed: boolean;
  phase2Approved: boolean;
  outcome: E4EnforceOutcome;
}

function tipStatesFromContext(context: HfmAnalysisContextResult): Record<string, string> {
  const snap = context.snapshot;
  const tips: Record<string, string> = {};
  if (!snap) return tips;
  const chartTf = String(snap.chartTimeframeAtStart || "").trim().toUpperCase();
  const pack = new Set<string>([...HFM_REASONING_REQUIRED_TFS, ...(chartTf ? [chartTf] : [])]);
  for (const tf of pack) {
    const ds = snap.timeframes?.[tf];
    if (!ds) {
      tips[tf] = "MISSING";
      continue;
    }
    if (ds.current || ds.historical?.some((c) => c.isCurrent)) tips[tf] = "FORMING";
    else if ((ds.historical?.length ?? 0) > 0) tips[tf] = "CLOSED";
    else tips[tf] = "MISSING";
  }
  return tips;
}

/**
 * Phase 2 must already be true for `allowed` to be true.
 * Engine 4E is evaluated on the same snapshot that would be sent to the model.
 */
export function evaluateOpenAiReasoningGate(
  context: HfmAnalysisContextResult,
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>,
): OpenAiReasoningGate {
  const snap = context.snapshot;
  const phase2Approved = snap?.dataQuality?.approvedForAiReasoning === true
    && snap.dataQuality.status === "VALID";
  const built = snap
    ? buildEnforcementQualityFromAnalysisSnapshot({
        snapshot: snap,
        requiredTimeframes: HFM_REASONING_REQUIRED_TFS,
        primaryTimeframe: snap.chartTimeframeAtStart ?? "H1",
        tipStates: tipStatesFromContext(context),
        sourceIdPrefix: "e4-openai",
      })
    : { ok: false as const, errors: [{ path: "snapshot", message: "snapshot missing" }] };

  const outcome = requireE4Capability({
    quality: built.ok ? built.quality : null,
    consumer: "openai",
    capability: "openai_analysis",
    expectedSymbol: snap?.symbol ?? null,
    expectedSourceId: built.ok ? built.adapterSourceId : null,
    expectedTimeframe: built.ok ? built.primaryTimeframe : null,
    expectedSnapshotHash: snap?.snapshotHash ?? null,
    phase2Approval: {
      approvedForAiReasoning: phase2Approved,
      approvedForAiReason: snap?.dataQuality?.policyNote ?? null,
      phase2Status: snap?.dataQuality?.status ?? null,
    },
    candleFormation: built.ok ? built.candleFormation : "unknown",
    mifNativeStatus: snap?.dataQuality?.status ?? null,
    env,
  });

  return {
    allowed: phase2Approved && outcome.allowed,
    phase2Approved,
    outcome,
  };
}
