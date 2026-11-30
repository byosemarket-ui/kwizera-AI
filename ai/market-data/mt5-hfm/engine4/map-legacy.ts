/**
 * Engine 4 — Phase 4B.2 pure status / finding mappers.
 * Side-effect free. Does not invent evidence or mutate Phase 2 / MIF gates.
 */
import { resolveE4ReasonCode } from "./reason-codes.js";
import {
  E4_FEED_PROCESS_STATES,
  E4_QUALITY_STATUSES,
  type E4FeedProcessState,
  type E4QualityFinding,
  type E4QualityStatus,
  type E4Severity,
} from "./types.js";
import { deriveQualityStatusFromFindings } from "./derive-rollup.js";

export type E4LegacyQualitySource =
  | "phase2"
  | "quote_data_quality"
  | "mif_scoped"
  | "feed_process"
  | "unknown";

export interface E4LegacyIssueLike {
  code?: string | null;
  message?: string | null;
  severity?: string | null;
  symbol?: string | null;
  timeframe?: string | null;
  sourceField?: string | null;
  timestamp?: string | null;
}

/** Map Phase 2 analysis quality status → canonical (does not touch approvedForAiReasoning). */
export function mapPhase2QualityStatusToE4(
  status: string | null | undefined,
): E4QualityStatus {
  switch (String(status ?? "").trim().toUpperCase()) {
    case "VALID":
      return "VALID";
    case "DEGRADED":
      return "DEGRADED";
    case "STALE":
      return "STALE";
    case "INCOMPLETE":
      return "INCOMPLETE";
    case "INVALID":
      return "INVALID";
    case "UNAVAILABLE":
      return "UNAVAILABLE";
    case "":
    case "UNKNOWN":
      return "DEGRADED";
    default:
      return "DEGRADED";
  }
}

/** Map Engine 1 HfmDataQualityStatus → canonical. */
export function mapQuoteDataQualityStatusToE4(
  status: string | null | undefined,
): E4QualityStatus {
  switch (String(status ?? "").trim().toUpperCase()) {
    case "OK":
      return "VALID";
    case "DEGRADED":
      return "DEGRADED";
    case "STALE":
      return "STALE";
    case "UNAVAILABLE":
      return "UNAVAILABLE";
    case "INVALID":
      return "INVALID";
    case "":
    case "UNKNOWN":
      return "DEGRADED";
    default:
      return "DEGRADED";
  }
}

/**
 * Map MIF scoped status → canonical (status-only fallback).
 * WARNING is not DEGRADED/INVALID — contribution stays VALID unless findings say otherwise.
 * BLOCKED is not INVALID and does NOT claim physical feed unavailability by itself.
 * Status-only BLOCKED → UNAVAILABLE is the documented conservative fallback when no
 * detailed findings exist; callers must prefer mapMifAssessmentToE4Findings.
 */
export function mapMifScopedStatusToE4(
  status: string | null | undefined,
): E4QualityStatus {
  switch (String(status ?? "").trim().toUpperCase()) {
    case "VALID":
      return "VALID";
    case "WARNING":
      // Do not equate WARNING with DEGRADED — status alone stays VALID; findings carry warn.
      return "VALID";
    case "DEGRADED":
      return "DEGRADED";
    case "BLOCKED":
      // Conservative status-only fallback — not a physical-feed claim.
      return "UNAVAILABLE";
    case "":
    case "UNKNOWN":
      return "DEGRADED";
    default:
      return "DEGRADED";
  }
}

export interface E4MifAssessmentLike {
  status?: string | null;
  findings?: readonly E4LegacyIssueLike[] | null;
  warningCodes?: readonly string[] | null;
  blockingCodes?: readonly string[] | null;
  providerSymbol?: string | null;
  assessmentId?: string | null;
  inputIdentity?: string | null;
}

/**
 * Prefer detailed MIF findings over status-only mapping.
 * Preserves original MIF status/codes in evidenceRefs.
 * Never invents FEED_UNAVAILABLE solely from BLOCKED.
 */
export function mapMifAssessmentToE4Findings(assessment: E4MifAssessmentLike | null | undefined): {
  findings: E4QualityFinding[];
  derivedStatus: E4QualityStatus;
  mifStatusPreserved: string | null;
  usedStatusOnlyFallback: boolean;
} {
  const mifStatus = assessment?.status != null ? String(assessment.status) : null;
  const legacyIssues: E4LegacyIssueLike[] = [];
  for (const f of assessment?.findings ?? []) {
    legacyIssues.push(f);
  }
  for (const code of assessment?.blockingCodes ?? []) {
    legacyIssues.push({ code, severity: "blocking", message: `MIF blocking ${code}` });
  }
  for (const code of assessment?.warningCodes ?? []) {
    legacyIssues.push({ code, severity: "warning", message: `MIF warning ${code}` });
  }

  if (legacyIssues.length > 0) {
    const findings = mapLegacyIssuesToE4Findings(legacyIssues).map((f) => ({
      ...f,
      evidenceRefs: {
        ...f.evidenceRefs,
        mifScopedStatus: mifStatus,
        mifAssessmentId: assessment?.assessmentId ?? null,
        mifInputIdentity: assessment?.inputIdentity ?? null,
        mifProviderSymbol: assessment?.providerSymbol ?? null,
        notPhysicalFeedUnavailableClaim: true,
      },
    }));
    return {
      findings,
      derivedStatus: rollupMappedFindings(findings),
      mifStatusPreserved: mifStatus,
      usedStatusOnlyFallback: false,
    };
  }

  // Status-only path
  const mapped = mapMifScopedStatusToE4(mifStatus);
  if (!mifStatus || mapped === "VALID") {
    return {
      findings: [],
      derivedStatus: mapped,
      mifStatusPreserved: mifStatus,
      usedStatusOnlyFallback: true,
    };
  }

  const findings: E4QualityFinding[] = [
    {
      code: "E4_UNKNOWN_LEGACY",
      severity: mapped === "UNAVAILABLE" ? "blocking" : "degraded",
      statusContribution: mapped,
      message: `MIF status-only fallback from ${mifStatus} → ${mapped} (not a physical feed claim)`,
      affectedFields: [],
      evidenceRefs: {
        mifScopedStatus: mifStatus,
        statusOnlyFallback: true,
        notPhysicalFeedUnavailableClaim: true,
        mifAssessmentId: assessment?.assessmentId ?? null,
        mifInputIdentity: assessment?.inputIdentity ?? null,
      },
      blockingDefault: mapped === "UNAVAILABLE" || mapped === "INVALID",
    },
  ];

  // For BLOCKED status-only, use dedicated feed code only as conservative quality
  // contribution WITHOUT claiming physical unavailability in the message evidence flag.
  if (String(mifStatus).toUpperCase() === "BLOCKED") {
    findings[0] = {
      ...mapLegacyIssueToE4Finding({
        code: "FEED_UNAVAILABLE",
        severity: "blocking",
        message:
          "MIF BLOCKED status-only fallback → UNAVAILABLE (conservative; not proof of physical feed outage)",
      }),
      evidenceRefs: {
        mifScopedStatus: "BLOCKED",
        statusOnlyFallback: true,
        notPhysicalFeedUnavailableClaim: true,
        mifAssessmentId: assessment?.assessmentId ?? null,
        mifInputIdentity: assessment?.inputIdentity ?? null,
        physicalFeedUnavailable: false,
      },
    };
  }

  return {
    findings,
    derivedStatus: rollupMappedFindings(findings),
    mifStatusPreserved: mifStatus,
    usedStatusOnlyFallback: true,
  };
}

/**
 * Map operational/session/feed labels into E4FeedProcessState.
 * Returns null when the label is not an operational state (may be a quality status).
 */
export function mapOperationalStateToE4FeedProcess(
  raw: string | null | undefined,
): E4FeedProcessState | null {
  const s = String(raw ?? "").trim().toUpperCase();
  if (!s) return null;
  // Normalize common Engine 1 / hub aliases
  const aliases: Record<string, E4FeedProcessState> = {
    LIVE: "LIVE",
    DISCONNECTED: "DISCONNECTED",
    MARKET_OPEN: "MARKET_OPEN",
    OPEN: "MARKET_OPEN",
    MARKET_CLOSED: "MARKET_CLOSED",
    CLOSED: "MARKET_CLOSED",
    TRADING_BREAK: "TRADING_BREAK",
    MARKET_HOLIDAY: "MARKET_HOLIDAY",
    HOLIDAY: "MARKET_HOLIDAY",
    FEED_AVAILABLE: "FEED_AVAILABLE",
    FEED_UNAVAILABLE: "FEED_UNAVAILABLE",
    MT5_DISCONNECTED: "MT5_DISCONNECTED",
    MT5_PROCESS_UP: "MT5_PROCESS_UP",
    MT5_PROCESS_DOWN: "MT5_PROCESS_DOWN",
    SESSION_UNKNOWN: "SESSION_UNKNOWN",
    UNKNOWN: "SESSION_UNKNOWN",
  };
  const mapped = aliases[s];
  if (mapped) return mapped;
  if ((E4_FEED_PROCESS_STATES as readonly string[]).includes(s)) {
    return s as E4FeedProcessState;
  }
  return null;
}

/** True when a string is a canonical quality status (not an operational label). */
export function isE4CanonicalQualityStatus(raw: string | null | undefined): boolean {
  return (E4_QUALITY_STATUSES as readonly string[]).includes(
    String(raw ?? "").trim().toUpperCase(),
  );
}

function mapLegacySeverity(
  raw: string | null | undefined,
  fallback: E4Severity,
): E4Severity {
  switch (String(raw ?? "").trim().toLowerCase()) {
    case "error":
    case "blocking":
      return "blocking";
    case "degraded":
      return "degraded";
    case "warning":
    case "warn":
      return "warning";
    case "info":
      return "info";
    default:
      return fallback;
  }
}

/**
 * Map a legacy issue/finding into a canonical E4QualityFinding.
 * Unknown codes → E4_UNKNOWN_LEGACY with evidenceRefs.legacyCode preserved.
 */
export function mapLegacyIssueToE4Finding(
  issue: E4LegacyIssueLike | null | undefined,
  opts?: { forceStatusContribution?: E4QualityStatus },
): E4QualityFinding {
  const resolved = resolveE4ReasonCode(issue?.code);
  const def = resolved.definition;
  const evidence: Record<string, string | number | boolean | null> = {};
  if (resolved.unknown && resolved.matchedLegacy) {
    evidence.legacyCode = resolved.matchedLegacy;
    evidence.unknownLegacy = true;
  } else if (resolved.matchedLegacy) {
    evidence.legacyCode = resolved.matchedLegacy;
  }
  if (issue?.sourceField) evidence.sourceField = issue.sourceField;
  if (issue?.timestamp) evidence.legacyTimestamp = issue.timestamp;
  if (issue?.symbol) evidence.symbol = issue.symbol;
  if (issue?.timeframe) evidence.timeframe = issue.timeframe;

  // HIGH_GAP_RATIO must remain warning / non-blocking regardless of legacy severity.
  const isHighGap = def.code === "E4_HIGH_GAP_RATIO";
  const severity = isHighGap
    ? "warning"
    : mapLegacySeverity(issue?.severity, def.severity);

  return {
    code: def.code,
    severity,
    statusContribution: opts?.forceStatusContribution ?? def.statusContribution,
    message: String(issue?.message ?? def.description),
    affectedFields: issue?.sourceField ? [issue.sourceField] : [],
    evidenceRefs: evidence,
    blockingDefault: isHighGap ? false : def.blockingDefault,
  };
}

export function mapLegacyIssuesToE4Findings(
  issues: readonly E4LegacyIssueLike[] | null | undefined,
): E4QualityFinding[] {
  if (!issues?.length) return [];
  return issues.map((i) => mapLegacyIssueToE4Finding(i));
}

/**
 * Empty-feed classification (OD-5):
 * MT5 process UP + no usable observation ⇒ UNAVAILABLE (not INVALID).
 * Process and session states remain separate.
 */
export function classifyEmptyFeedQuality(input: {
  mt5ProcessUp: boolean;
  usableObservation: boolean;
  marketSessionState?: string | null;
}): {
  qualityStatus: E4QualityStatus;
  finding: E4QualityFinding | null;
  feedProcessStates: E4FeedProcessState[];
} {
  const feedProcessStates: E4FeedProcessState[] = [];
  feedProcessStates.push(input.mt5ProcessUp ? "MT5_PROCESS_UP" : "MT5_PROCESS_DOWN");
  const session = mapOperationalStateToE4FeedProcess(input.marketSessionState ?? null);
  if (session) feedProcessStates.push(session);

  if (input.usableObservation) {
    feedProcessStates.push("FEED_AVAILABLE");
    return { qualityStatus: "VALID", finding: null, feedProcessStates };
  }

  feedProcessStates.push("FEED_UNAVAILABLE");
  if (!input.mt5ProcessUp) {
    feedProcessStates.push("MT5_DISCONNECTED");
  }

  const finding = mapLegacyIssueToE4Finding({
    code: input.mt5ProcessUp ? "FEED_UNAVAILABLE" : "MT5_DISCONNECTED",
    message: input.mt5ProcessUp
      ? "MT5 process UP but expected feed has no usable observation"
      : "MT5 disconnected; no usable observation",
    severity: "blocking",
  });

  return {
    qualityStatus: "UNAVAILABLE",
    finding,
    feedProcessStates,
  };
}

/** Roll up mapped findings using Engine 4 precedence (pure). */
export function rollupMappedFindings(
  findings: readonly E4QualityFinding[],
): E4QualityStatus {
  return deriveQualityStatusFromFindings(findings);
}

/**
 * Map Phase 2 report-like object into findings + derived status.
 * Does NOT read or alter approvedForAiReasoning.
 */
export function mapPhase2ReportToE4Findings(report: {
  status?: string | null;
  errors?: readonly E4LegacyIssueLike[] | null;
  warnings?: readonly E4LegacyIssueLike[] | null;
}): {
  findings: E4QualityFinding[];
  derivedStatus: E4QualityStatus;
  phase2StatusMapped: E4QualityStatus;
} {
  const findings = [
    ...mapLegacyIssuesToE4Findings(report.errors ?? []),
    ...mapLegacyIssuesToE4Findings(report.warnings ?? []),
  ];
  const derivedStatus = findings.length
    ? rollupMappedFindings(findings)
    : mapPhase2QualityStatusToE4(report.status);
  return {
    findings,
    derivedStatus,
    phase2StatusMapped: mapPhase2QualityStatusToE4(report.status),
  };
}

/** C7 verdict → optional finding (recovery-triggered only; no scheduling here). */
export function mapC7VerdictToE4Finding(
  verdict: string | null | undefined,
): E4QualityFinding | null {
  const v = String(verdict ?? "").trim().toUpperCase();
  if (!v || v === "EXACT_MATCH") return null;
  if (v === "GENUINE_OHLC_MISMATCH" || v === "C7_MISMATCH" || v === "INVALID_OHLC") {
    return mapLegacyIssueToE4Finding({
      code: v === "INVALID_OHLC" ? "INVALID_OHLC" : "GENUINE_OHLC_MISMATCH",
      message: `C7 recovery reconcile verdict ${v}`,
      severity: v === "INVALID_OHLC" ? "blocking" : "degraded",
    });
  }
  // Unknown C7 verdict — transparent unknown, do not invent mismatch evidence beyond label
  return mapLegacyIssueToE4Finding({
    code: v,
    message: `Unrecognized C7 verdict ${v}`,
    severity: "warning",
  });
}
