/**
 * Engine 4 — Phase 4B.4 consumer policy evaluation (pure).
 * Does not mutate quality results, call networks, write DB, or schedule work.
 * Does not activate production consumers or grant execution authority.
 */
import {
  E4_POLICY_CONTRACT_ID,
  E4_POLICY_SCHEMA_VERSION,
  E4_POLICY_VERSION,
  E4_SAFETY,
} from "./contracts.js";
import type {
  E4Capability,
  E4ConsumerId,
  E4ConsumerPolicyResult,
  E4DisplayAction,
  E4EvaluateConsumerPolicyInput,
  E4EvaluateConsumerPolicyResult,
  E4Phase2ApprovalContext,
  E4PolicyDecision,
  E4QualityResult,
  E4QualityStatus,
} from "./types.js";
import { E4_CONSUMER_IDS, E4_QUALITY_STATUSES } from "./types.js";
import { validateE4QualityResult } from "./validate-contract.js";

const ALWAYS_DENIED: readonly E4Capability[] = [
  "broker_order_submission",
  "execution_authorization",
] as const;

const ALL_ANALYTICAL: readonly E4Capability[] = [
  "openai_analysis",
  "charts_intelligence_normal",
  "charts_intelligence_diagnostic",
  "charts_intelligence_display_existing",
  "new_orchestration",
  "new_confirmed_analysis",
  "new_scenario_generation",
  "new_order_decision",
  "mif_normal",
  "mif_restricted",
  "mif_display_existing",
  "scenario_normal",
  "scenario_restricted",
  "scenario_display_existing",
  "od_analytical_candidate",
] as const;

function isE4ConsumerId(v: string): v is E4ConsumerId {
  return (E4_CONSUMER_IDS as readonly string[]).includes(v);
}

function isE4QualityStatus(v: string): v is E4QualityStatus {
  return (E4_QUALITY_STATUSES as readonly string[]).includes(v);
}

function uniqSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

function uniqCaps(values: readonly E4Capability[]): E4Capability[] {
  return [...new Set(values)].sort() as E4Capability[];
}

function denyAllExcept(permitted: readonly E4Capability[]): E4Capability[] {
  const allow = new Set(permitted);
  const denied: E4Capability[] = [];
  for (const c of ALL_ANALYTICAL) {
    if (!allow.has(c)) denied.push(c);
  }
  for (const c of ALWAYS_DENIED) denied.push(c);
  // Display caps not in permitted also denied unless explicitly allowed
  if (!allow.has("market_watch_display")) denied.push("market_watch_display");
  if (!allow.has("historical_chart_display")) denied.push("historical_chart_display");
  return uniqCaps(denied);
}

function findingCodes(q: E4QualityResult): string[] {
  return uniqSorted(q.findings.map((f) => f.code));
}

function buildProvenance(
  q: E4QualityResult,
  phase2: E4Phase2ApprovalContext | null | undefined,
): E4ConsumerPolicyResult["provenance"] {
  return {
    qualityId: q.qualityId,
    qualityContractId: q.contractId,
    qualitySchemaVersion: q.schemaVersion,
    qualityRuleVersion: q.ruleVersion,
    sourceId: q.sourceId,
    symbol: q.symbol,
    timeframe: q.timeframe,
    dataKind: q.dataKind,
    quoteVersionId: q.lineage.quoteVersionId ?? null,
    snapshotHash: q.lineage.snapshotHash ?? null,
    findingCodes: findingCodes(q),
    phase2ApprovedForAiReasoning:
      phase2 == null ? null : Boolean(phase2.approvedForAiReasoning),
    phase2ApprovedForAiReason:
      phase2?.approvedForAiReason != null
        ? String(phase2.approvedForAiReason)
        : phase2?.policyNote != null
          ? String(phase2.policyNote)
          : null,
  };
}

function finish(args: {
  consumer: E4ConsumerId;
  quality: E4QualityResult;
  decision: E4PolicyDecision;
  displayAction: E4DisplayAction;
  permitted: readonly E4Capability[];
  restrictions: readonly string[];
  reasonCodes: readonly string[];
  userExplanation: string;
  phase2?: E4Phase2ApprovalContext | null;
  evaluatedAtMs: number;
}): E4ConsumerPolicyResult {
  const permittedCapabilities = uniqCaps(args.permitted);
  return {
    contractId: E4_POLICY_CONTRACT_ID,
    schemaVersion: E4_POLICY_SCHEMA_VERSION,
    policyVersion: E4_POLICY_VERSION,
    consumer: args.consumer,
    qualityId: args.quality.qualityId,
    evaluatedAt: new Date(args.evaluatedAtMs).toISOString(),
    evaluatedAtMs: args.evaluatedAtMs,
    inputQualityStatus: args.quality.qualityStatus,
    decision: args.decision,
    displayAction: args.displayAction,
    permittedCapabilities,
    deniedCapabilities: denyAllExcept(permittedCapabilities),
    restrictions: uniqSorted(args.restrictions),
    reasonCodes: uniqSorted(args.reasonCodes),
    userExplanation: args.userExplanation,
    provenance: buildProvenance(args.quality, args.phase2),
    placesOrders: E4_SAFETY.placesOrders,
    acceptsForExecution: E4_SAFETY.acceptsForExecution,
    analyticalConfidenceIsNotWinProbability:
      E4_SAFETY.analyticalConfidenceIsNotWinProbability,
  };
}

function blocked(
  consumer: E4ConsumerId,
  quality: E4QualityResult,
  reasonCodes: string[],
  explanation: string,
  evaluatedAtMs: number,
  phase2?: E4Phase2ApprovalContext | null,
  extraRestrictions: string[] = [],
): E4ConsumerPolicyResult {
  return finish({
    consumer,
    quality,
    decision: "BLOCKED",
    displayAction: "NONE",
    permitted: [],
    restrictions: [
      `quality_status_${quality.qualityStatus.toLowerCase()}`,
      ...extraRestrictions,
    ],
    reasonCodes,
    userExplanation: explanation,
    phase2,
    evaluatedAtMs,
  });
}

function evaluateOpenAi(
  quality: E4QualityResult,
  phase2: E4Phase2ApprovalContext | null | undefined,
  evaluatedAtMs: number,
): E4EvaluateConsumerPolicyResult {
  if (phase2 == null || typeof phase2.approvedForAiReasoning !== "boolean") {
    return {
      ok: false,
      errors: [
        {
          path: "phase2Approval",
          message:
            "phase2Approval.approvedForAiReasoning required for openai consumer (fail-closed)",
        },
      ],
    };
  }

  const status = quality.qualityStatus;
  if (status !== "VALID") {
    return {
      ok: true,
      result: blocked(
        "openai",
        quality,
        [`E4_POLICY_OPENAI_BLOCKED_${status}`, "E4_POLICY_QUALITY_NOT_VALID"],
        `OpenAI analysis blocked: Engine 4 quality is ${status}`,
        evaluatedAtMs,
        phase2,
      ),
    };
  }

  // VALID — still subject to Phase 2 fail-closed gate (additive).
  if (!phase2.approvedForAiReasoning) {
    return {
      ok: true,
      result: blocked(
        "openai",
        quality,
        [
          "E4_POLICY_OPENAI_PHASE2_NOT_APPROVED",
          "E4_POLICY_PHASE2_GATE_PRESERVED",
        ],
        "OpenAI analysis blocked: Phase 2 approvedForAiReasoning is false (Engine 4 VALID is not sufficient)",
        evaluatedAtMs,
        phase2,
        ["phase2_approvedForAiReasoning_false"],
      ),
    };
  }

  return {
    ok: true,
    result: finish({
      consumer: "openai",
      quality,
      decision: "NORMAL",
      displayAction: "NONE",
      permitted: ["openai_analysis"],
      restrictions: ["phase2_gate_still_required_at_runtime"],
      reasonCodes: [
        "E4_POLICY_OPENAI_ALLOWED",
        "E4_POLICY_PHASE2_APPROVED",
      ],
      userExplanation:
        "OpenAI analysis permitted under Engine 4 VALID and Phase 2 approvedForAiReasoning=true (additive; does not replace runtime gate)",
      phase2,
      evaluatedAtMs,
    }),
  };
}

function evaluateChartsIntelligence(
  quality: E4QualityResult,
  evaluatedAtMs: number,
): E4ConsumerPolicyResult {
  switch (quality.qualityStatus) {
    case "VALID":
      return finish({
        consumer: "charts_intelligence",
        quality,
        decision: "NORMAL",
        displayAction: "DISPLAY",
        permitted: [
          "charts_intelligence_normal",
          "charts_intelligence_diagnostic",
          "charts_intelligence_display_existing",
          "new_orchestration",
          "new_confirmed_analysis",
          "new_scenario_generation",
        ],
        restrictions: ["no_new_order_decision_without_od_policy"],
        reasonCodes: ["E4_POLICY_CI_NORMAL"],
        userExplanation: "Charts Intelligence NORMAL under VALID quality",
        evaluatedAtMs,
      });
    case "DEGRADED":
      return finish({
        consumer: "charts_intelligence",
        quality,
        decision: "RESTRICTED",
        displayAction: "DISPLAY_WITH_QUALITY_WARNING",
        permitted: [
          "charts_intelligence_diagnostic",
          "charts_intelligence_display_existing",
        ],
        restrictions: [
          "diagnostic_only",
          "no_normal_or_confirmed_claims",
          "attach_quality_restrictions",
          "no_new_order_decision",
        ],
        reasonCodes: ["E4_POLICY_CI_RESTRICTED_DEGRADED"],
        userExplanation:
          "Charts Intelligence RESTRICTED: diagnostic analysis only under DEGRADED; no Order Decision creation",
        evaluatedAtMs,
      });
    case "STALE":
      return finish({
        consumer: "charts_intelligence",
        quality,
        decision: "DISPLAY_ONLY",
        displayAction: "DISPLAY_WITH_STALE_WARNING",
        permitted: ["charts_intelligence_display_existing"],
        restrictions: [
          "stale_warning_required",
          "no_new_orchestration",
          "no_new_confirmed_analysis",
          "no_new_scenario_generation",
          "no_new_order_decision",
        ],
        reasonCodes: ["E4_POLICY_CI_DISPLAY_ONLY_STALE"],
        userExplanation:
          "Charts Intelligence DISPLAY_ONLY under STALE: existing outputs with stale warning; no new orchestration/analysis/scenarios/OD",
        evaluatedAtMs,
      });
    default:
      return blocked(
        "charts_intelligence",
        quality,
        [`E4_POLICY_CI_BLOCKED_${quality.qualityStatus}`],
        `Charts Intelligence blocked under ${quality.qualityStatus}`,
        evaluatedAtMs,
      );
  }
}

function evaluateMif(
  quality: E4QualityResult,
  evaluatedAtMs: number,
): E4ConsumerPolicyResult {
  switch (quality.qualityStatus) {
    case "VALID":
      return finish({
        consumer: "mif_orchestration",
        quality,
        decision: "NORMAL",
        displayAction: "DISPLAY",
        permitted: ["mif_normal", "mif_restricted", "mif_display_existing"],
        restrictions: [
          "adapter_library_only",
          "no_competing_mif_ai_approval_gate",
          "preserve_original_mif_findings",
        ],
        reasonCodes: ["E4_POLICY_MIF_NORMAL"],
        userExplanation:
          "MIF NORMAL under VALID (adapter/library consumer of Engine 4 quality)",
        evaluatedAtMs,
      });
    case "DEGRADED":
      return finish({
        consumer: "mif_orchestration",
        quality,
        decision: "RESTRICTED",
        displayAction: "DISPLAY_WITH_QUALITY_WARNING",
        permitted: ["mif_restricted", "mif_display_existing"],
        restrictions: [
          "restricted_mif_use",
          "preserve_original_mif_findings",
          "attach_quality_restrictions",
        ],
        reasonCodes: ["E4_POLICY_MIF_RESTRICTED"],
        userExplanation: "MIF RESTRICTED under DEGRADED",
        evaluatedAtMs,
      });
    case "STALE":
      return finish({
        consumer: "mif_orchestration",
        quality,
        decision: "DISPLAY_ONLY",
        displayAction: "DISPLAY_WITH_STALE_WARNING",
        permitted: ["mif_display_existing"],
        restrictions: [
          "stale_warning_required",
          "preserve_original_mif_findings",
          "no_new_mif_orchestration",
        ],
        reasonCodes: ["E4_POLICY_MIF_DISPLAY_ONLY"],
        userExplanation: "MIF DISPLAY_ONLY under STALE",
        evaluatedAtMs,
      });
    default:
      return blocked(
        "mif_orchestration",
        quality,
        [`E4_POLICY_MIF_BLOCKED_${quality.qualityStatus}`],
        `MIF blocked under ${quality.qualityStatus}`,
        evaluatedAtMs,
      );
  }
}

function evaluateScenarios(
  quality: E4QualityResult,
  evaluatedAtMs: number,
  candleFormation: E4EvaluateConsumerPolicyInput["candleFormation"],
): E4ConsumerPolicyResult {
  const forming =
    candleFormation === "forming"
      ? (["forming_candle_not_closed_confirmation"] as const)
      : ([] as const);

  switch (quality.qualityStatus) {
    case "VALID": {
      const permitted: E4Capability[] =
        candleFormation === "forming"
          ? ["scenario_restricted", "scenario_display_existing"]
          : ["scenario_normal", "scenario_restricted", "scenario_display_existing"];
      return finish({
        consumer: "scenarios",
        quality,
        decision: candleFormation === "forming" ? "RESTRICTED" : "NORMAL",
        displayAction: "DISPLAY",
        permitted,
        restrictions: [
          ...forming,
          "never_treat_forming_candle_as_closed_confirmation",
        ],
        reasonCodes:
          candleFormation === "forming"
            ? ["E4_POLICY_SCENARIO_RESTRICTED_FORMING", "E4_POLICY_SCENARIO_NORMAL_BASE"]
            : ["E4_POLICY_SCENARIO_NORMAL"],
        userExplanation:
          candleFormation === "forming"
            ? "Scenarios RESTRICTED: forming candle cannot be treated as closed confirmation"
            : "Scenarios NORMAL under VALID quality",
        evaluatedAtMs,
      });
    }
    case "DEGRADED":
      return finish({
        consumer: "scenarios",
        quality,
        decision: "RESTRICTED",
        displayAction: "DISPLAY_WITH_QUALITY_WARNING",
        permitted: ["scenario_restricted", "scenario_display_existing"],
        restrictions: [
          ...forming,
          "restricted_scenario_must_carry_quality_restrictions",
          "attach_quality_restrictions",
          "no_new_order_decision",
        ],
        reasonCodes: ["E4_POLICY_SCENARIO_RESTRICTED"],
        userExplanation:
          "Scenarios RESTRICTED under DEGRADED; quality restrictions must be attached",
        evaluatedAtMs,
      });
    case "STALE":
      return finish({
        consumer: "scenarios",
        quality,
        decision: "DISPLAY_ONLY",
        displayAction: "DISPLAY_WITH_STALE_WARNING",
        permitted: ["scenario_display_existing"],
        restrictions: [
          ...forming,
          "existing_scenarios_only",
          "no_new_scenario_generation",
          "stale_warning_required",
        ],
        reasonCodes: ["E4_POLICY_SCENARIO_DISPLAY_ONLY_STALE"],
        userExplanation:
          "Scenarios DISPLAY_ONLY under STALE: existing scenarios only; no new generation",
        evaluatedAtMs,
      });
    default:
      return blocked(
        "scenarios",
        quality,
        [`E4_POLICY_SCENARIO_BLOCKED_${quality.qualityStatus}`],
        `Scenarios blocked under ${quality.qualityStatus}`,
        evaluatedAtMs,
        null,
        [...forming],
      );
  }
}

function evaluateOrderDecision(
  quality: E4QualityResult,
  evaluatedAtMs: number,
  candleFormation: E4EvaluateConsumerPolicyInput["candleFormation"],
): E4ConsumerPolicyResult {
  if (quality.qualityStatus !== "VALID") {
    return blocked(
      "od_persistence",
      quality,
      [`E4_POLICY_OD_BLOCKED_${quality.qualityStatus}`],
      `Order Decision analytical candidate creation blocked under ${quality.qualityStatus}`,
      evaluatedAtMs,
      null,
      ["analytical_candidate_only", "not_execution_authorization"],
    );
  }
  if (candleFormation === "forming") {
    return blocked(
      "od_persistence",
      quality,
      ["E4_POLICY_OD_BLOCKED_FORMING_CANDLE"],
      "Order Decision analytical candidate creation blocked: forming candle is not closed confirmation",
      evaluatedAtMs,
      null,
      [
        "forming_candle_not_closed_confirmation",
        "analytical_candidate_only",
        "not_execution_authorization",
      ],
    );
  }
  return finish({
    consumer: "od_persistence",
    quality,
    decision: "NORMAL",
    displayAction: "NONE",
    permitted: ["od_analytical_candidate"],
    restrictions: [
      "analytical_candidate_only",
      "not_execution_authorization",
      "subject_to_existing_authorization_and_validation",
      "order_decision_worker_not_activated_by_policy",
    ],
    reasonCodes: ["E4_POLICY_OD_CANDIDATE_ELIGIBLE"],
    userExplanation:
      "Eligible for analytical Order Decision candidate creation under VALID (not broker execution)",
    evaluatedAtMs,
  });
}

function evaluateMarketWatch(
  quality: E4QualityResult,
  evaluatedAtMs: number,
): E4ConsumerPolicyResult {
  const status = quality.qualityStatus;
  const displayAction: E4DisplayAction =
    status === "VALID"
      ? "DISPLAY"
      : status === "STALE"
        ? "DISPLAY_WITH_STALE_WARNING"
        : status === "UNAVAILABLE"
          ? "REPORT_UNAVAILABLE"
          : status === "INVALID"
            ? "DISPLAY_WITH_QUALITY_WARNING"
            : status === "INCOMPLETE"
              ? "DISPLAY_WITH_GAP_LABELS"
              : "DISPLAY_WITH_QUALITY_WARNING";

  return finish({
    consumer: "market_watch",
    quality,
    decision: "NORMAL",
    displayAction,
    permitted: ["market_watch_display"],
    restrictions: [
      "display_only_not_analytical_approval",
      `quality_label_${status.toLowerCase()}_required`,
    ],
    reasonCodes: [`E4_POLICY_MW_DISPLAY_${status}`],
    userExplanation: `Market Watch may display quality status ${status} with accurate labels/warnings (not analytical approval)`,
    evaluatedAtMs,
  });
}

function evaluateHistoricalCharts(
  quality: E4QualityResult,
  evaluatedAtMs: number,
): E4ConsumerPolicyResult {
  switch (quality.qualityStatus) {
    case "VALID":
      return finish({
        consumer: "historical_charts",
        quality,
        decision: "NORMAL",
        displayAction: "DISPLAY",
        permitted: ["historical_chart_display"],
        restrictions: ["no_incompatible_time_domain_mixing"],
        reasonCodes: ["E4_POLICY_HC_DISPLAY"],
        userExplanation: "Historical charts DISPLAY under VALID",
        evaluatedAtMs,
      });
    case "DEGRADED":
      return finish({
        consumer: "historical_charts",
        quality,
        decision: "RESTRICTED",
        displayAction: "DISPLAY_WITH_QUALITY_WARNING",
        permitted: ["historical_chart_display"],
        restrictions: [
          "quality_warning_required",
          "no_incompatible_time_domain_mixing",
        ],
        reasonCodes: ["E4_POLICY_HC_DISPLAY_DEGRADED"],
        userExplanation: "Historical charts DISPLAY with quality warning under DEGRADED",
        evaluatedAtMs,
      });
    case "INCOMPLETE":
      return finish({
        consumer: "historical_charts",
        quality,
        decision: "RESTRICTED",
        displayAction: "DISPLAY_WITH_GAP_LABELS",
        permitted: ["historical_chart_display"],
        restrictions: [
          "explicit_gap_labels_required",
          "no_incompatible_time_domain_mixing",
        ],
        reasonCodes: ["E4_POLICY_HC_DISPLAY_GAPS"],
        userExplanation:
          "Historical charts DISPLAY with explicitly labelled gaps under INCOMPLETE",
        evaluatedAtMs,
      });
    case "STALE":
      return finish({
        consumer: "historical_charts",
        quality,
        decision: "DISPLAY_ONLY",
        displayAction: "DISPLAY_WITH_STALE_WARNING",
        permitted: ["historical_chart_display"],
        restrictions: [
          "stale_warning_required",
          "subject_to_existing_chart_rules",
          "no_incompatible_time_domain_mixing",
        ],
        reasonCodes: ["E4_POLICY_HC_DISPLAY_STALE"],
        userExplanation: "Historical charts DISPLAY with stale warning under STALE",
        evaluatedAtMs,
      });
    case "INVALID":
      return finish({
        consumer: "historical_charts",
        quality,
        decision: "RESTRICTED",
        displayAction: "EXCLUDE_INVALID_BARS",
        permitted: ["historical_chart_display"],
        restrictions: [
          "exclude_invalid_bars",
          "preserve_exclusion_reason",
          "no_fabricated_replacement_bars",
          "no_incompatible_time_domain_mixing",
        ],
        reasonCodes: ["E4_POLICY_HC_EXCLUDE_INVALID"],
        userExplanation:
          "Historical charts must EXCLUDE invalid bars and preserve exclusion reasons",
        evaluatedAtMs,
      });
    case "UNAVAILABLE":
      return finish({
        consumer: "historical_charts",
        quality,
        decision: "BLOCKED",
        displayAction: "REPORT_UNAVAILABLE",
        permitted: [],
        restrictions: [
          "no_fabricated_data",
          "report_unavailable_clearly",
          "no_incompatible_time_domain_mixing",
        ],
        reasonCodes: ["E4_POLICY_HC_UNAVAILABLE"],
        userExplanation:
          "Historical charts: no fabricated data; report unavailable clearly",
        evaluatedAtMs,
      });
    default: {
      const _exhaustive: never = quality.qualityStatus;
      return blocked(
        "historical_charts",
        quality,
        ["E4_POLICY_HC_UNKNOWN_STATUS"],
        `Historical charts fail-closed for status ${String(_exhaustive)}`,
        evaluatedAtMs,
      );
    }
  }
}

/**
 * Evaluate approved consumer policy against a validated Engine 4 quality result.
 * Pure / deterministic / fail-closed. Never mutates `input.quality`.
 */
export function evaluateE4ConsumerPolicy(
  input: E4EvaluateConsumerPolicyInput,
): E4EvaluateConsumerPolicyResult {
  if (!input || typeof input !== "object") {
    return { ok: false, errors: [{ path: "$", message: "policy input required" }] };
  }

  const shape = validateE4QualityResult(input.quality);
  if (!shape.ok) {
    return {
      ok: false,
      errors: shape.issues.map((i) => ({
        path: `quality.${i.path}`,
        message: i.message,
      })),
    };
  }

  const quality = input.quality;
  if (!quality.qualityId || !String(quality.qualityId).trim()) {
    return {
      ok: false,
      errors: [{ path: "quality.qualityId", message: "qualityId required" }],
    };
  }
  if (!quality.sourceId || !String(quality.sourceId).trim()) {
    return {
      ok: false,
      errors: [{ path: "quality.sourceId", message: "sourceId required" }],
    };
  }
  if (!isE4QualityStatus(quality.qualityStatus)) {
    return {
      ok: false,
      errors: [
        {
          path: "quality.qualityStatus",
          message: `unknown quality status ${String(quality.qualityStatus)}`,
        },
      ],
    };
  }

  const consumerRaw = String(input.consumer ?? "").trim();
  if (!consumerRaw || !isE4ConsumerId(consumerRaw)) {
    return {
      ok: false,
      errors: [
        {
          path: "consumer",
          message: `unknown consumer ${consumerRaw || "(empty)"} (fail-closed)`,
        },
      ],
    };
  }

  const evaluatedAtMs =
    input.evaluatedAtMs != null && Number.isFinite(input.evaluatedAtMs)
      ? input.evaluatedAtMs
      : quality.evaluatedAtMs;

  if (!Number.isFinite(evaluatedAtMs)) {
    return {
      ok: false,
      errors: [{ path: "evaluatedAtMs", message: "evaluatedAtMs invalid" }],
    };
  }

  switch (consumerRaw) {
    case "openai":
      return evaluateOpenAi(quality, input.phase2Approval, evaluatedAtMs);
    case "charts_intelligence":
      return { ok: true, result: evaluateChartsIntelligence(quality, evaluatedAtMs) };
    case "mif_orchestration":
      return { ok: true, result: evaluateMif(quality, evaluatedAtMs) };
    case "scenarios":
      return {
        ok: true,
        result: evaluateScenarios(quality, evaluatedAtMs, input.candleFormation),
      };
    case "od_persistence":
      return {
        ok: true,
        result: evaluateOrderDecision(quality, evaluatedAtMs, input.candleFormation),
      };
    case "market_watch":
      return { ok: true, result: evaluateMarketWatch(quality, evaluatedAtMs) };
    case "historical_charts":
      return { ok: true, result: evaluateHistoricalCharts(quality, evaluatedAtMs) };
    default: {
      const _never: never = consumerRaw;
      return {
        ok: false,
        errors: [
          {
            path: "consumer",
            message: `unhandled consumer ${String(_never)} (fail-closed)`,
          },
        ],
      };
    }
  }
}

/**
 * Convenience: evaluate every known consumer for the same quality snapshot.
 * Still pure; does not mutate quality.
 */
export function evaluateE4AllConsumerPolicies(
  input: Omit<E4EvaluateConsumerPolicyInput, "consumer"> & {
    phase2Approval?: E4Phase2ApprovalContext | null;
  },
): {
  ok: boolean;
  results: Partial<Record<E4ConsumerId, E4ConsumerPolicyResult>>;
  errors: Array<{ consumer: string; path: string; message: string }>;
} {
  const results: Partial<Record<E4ConsumerId, E4ConsumerPolicyResult>> = {};
  const errors: Array<{ consumer: string; path: string; message: string }> = [];
  for (const consumer of E4_CONSUMER_IDS) {
    const out = evaluateE4ConsumerPolicy({ ...input, consumer });
    if (out.ok) {
      results[consumer] = out.result;
    } else {
      for (const e of out.errors) {
        errors.push({ consumer, path: e.path, message: e.message });
      }
    }
  }
  return { ok: errors.length === 0, results, errors };
}
