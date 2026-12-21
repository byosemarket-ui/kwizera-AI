/**
 * Phase 12 Step 12.2 (P12-F001 / P12-F004 / P12-F009) — causal source-authority join.
 *
 * The unified engine consumes two independently produced assessments. Before any relationship
 * can contribute evidence both must prove, with self-verifying digests, that they describe the
 * SAME evaluation class (LIVE or HISTORICAL_AS_OF), the SAME cutoff, the SAME canonical A1
 * graph, the SAME quality assessment, the SAME broker server and the SAME instrument metadata.
 *
 * Failure classes:
 *   MISMATCH     — sources are individually present but contradict each other  → BLOCKED
 *   UNAVAILABLE  — a source lacks (or fails) its own eligibility proof          → INSUFFICIENT_DATA
 */
import { applicableFibAs } from "../fibonacci/authority.js";
import type { MifFibonacciAssessment } from "../fibonacci/types.js";
import { parseConsumerAsOfSec } from "../numerical-admission.js";
import { verifiedPatternAuthority } from "../patterns/authority.js";
import type { MifChartPatternAssessment } from "../patterns/types.js";
import {
  MIF_UCA_AUTHORITY_UNAVAILABLE,
  MIF_UCA_CUTOFF_MISMATCH,
  MIF_UCA_GRAPH_MISMATCH,
  MIF_UCA_INSTRUMENT_MISMATCH,
  MIF_UCA_LEGACY_DESCRIPTIVE_ONLY,
  MIF_UCA_MIXED_EVALUATION_SCOPE,
  MIF_UCA_QUALITY_BINDING_MISMATCH,
  MIF_UCA_SERVER_MISMATCH,
  MIF_UCA_SNAPSHOT_MISMATCH,
  MIF_UCA_STRICT_CUTOFF_REQUIRED,
  type MifUnifiedChartAnalysisReasonCode,
} from "./codes.js";
import { contentDigest } from "./numeric.js";
import type {
  MifUnifiedAuthority,
  MifUnifiedChartAnalysisFinding,
  MifUnifiedEvaluationScope,
} from "./types.js";

export interface SourceJoinResult {
  authority: MifUnifiedAuthority;
  kind: "OK" | "UNAVAILABLE" | "MISMATCH";
  findings: MifUnifiedChartAnalysisFinding[];
  cutoff: number | null;
  fibonacciUsableUtc: number | null;
  impulseId: string | null;
}

export function joinSourceAuthority(input: {
  pattern: MifChartPatternAssessment;
  fibonacci: MifFibonacciAssessment;
  assessmentTimestamp: string | null;
  sharedCanonicalSnapshotIdentity?: string | null;
  expectedServer?: string | null;
}): SourceJoinResult {
  const { pattern, fibonacci } = input;
  const findings: MifUnifiedChartAnalysisFinding[] = [];
  const mismatch = new Set<string>();
  const unavailable = new Set<string>();
  const add = (
    kind: "MISMATCH" | "UNAVAILABLE",
    code: MifUnifiedChartAnalysisReasonCode,
    message: string,
    evidence?: Record<string, string | number | boolean | null>,
  ) => {
    (kind === "MISMATCH" ? mismatch : unavailable).add(code);
    findings.push({ code, severity: "blocking", message, ...(evidence ? { evidence } : {}) });
  };

  const cutoff = parseConsumerAsOfSec(input.assessmentTimestamp);
  if (cutoff == null) {
    add("UNAVAILABLE", MIF_UCA_STRICT_CUTOFF_REQUIRED, "an explicit parseable assessmentTimestamp (cutoff) is required");
  }

  const pa = pattern.causalAuthority ?? null;
  const fe = fibonacci.evidence ?? null;
  const legacy = !fe && fibonacci.engineVersion === "1.0.0";
  if (legacy) {
    findings.push({
      code: MIF_UCA_LEGACY_DESCRIPTIVE_ONLY,
      severity: "info",
      message: "legacy Fibonacci v1 record is descriptive only and carries no join proof",
    });
  }
  if (!pa || !verifiedPatternAuthority(pa)) {
    add("UNAVAILABLE", MIF_UCA_AUTHORITY_UNAVAILABLE, pa
      ? "pattern causal authority failed self-verification"
      : "pattern causal authority missing (legacy or non-strict A9 record)");
  } else if (!pa.eligible) {
    add("UNAVAILABLE", MIF_UCA_AUTHORITY_UNAVAILABLE, "pattern causal authority not eligible", {
      reasons: pa.reasons.join(","),
      status: pa.status,
    });
  }
  if (!fe) {
    add("UNAVAILABLE", MIF_UCA_AUTHORITY_UNAVAILABLE, "fibonacci evidence authority missing");
  } else if (!fe.eligible) {
    add("UNAVAILABLE", MIF_UCA_AUTHORITY_UNAVAILABLE, "fibonacci evidence authority not eligible", {
      lifecycle: fe.lifecycle,
      evaluation: fe.evaluation ?? null,
    });
  }

  let scope: MifUnifiedEvaluationScope = "NOT_ELIGIBLE";
  if (pa?.evaluation && fe?.evaluation) {
    if (pa.evaluation !== fe.evaluation) {
      add("MISMATCH", MIF_UCA_MIXED_EVALUATION_SCOPE, "pattern and Fibonacci evaluation scopes differ", {
        pattern: pa.evaluation,
        fibonacci: String(fe.evaluation),
      });
    } else {
      scope = pa.evaluation === "LIVE" ? "LIVE_CURRENT" : "HISTORICAL_AS_OF";
    }
  } else if (pa && fe && (pa.evaluation == null || fe.evaluation === "RETROSPECTIVE")) {
    add("UNAVAILABLE", MIF_UCA_AUTHORITY_UNAVAILABLE, "a source is retrospective / non-strict and cannot join", {
      pattern: pa.evaluation ?? "NONE",
      fibonacci: String(fe.evaluation ?? "NONE"),
    });
  }

  // Fibonacci proof (same strict classification, identical cutoff).
  if (fe && scope !== "NOT_ELIGIBLE" && cutoff != null) {
    const evaluation = scope === "LIVE_CURRENT" ? "LIVE" : "HISTORICAL_AS_OF";
    if (
      input.assessmentTimestamp
      && !applicableFibAs(fibonacci, evaluation, pattern.providerSymbol, pattern.timeframe, input.assessmentTimestamp)
    ) {
      add("UNAVAILABLE", MIF_UCA_AUTHORITY_UNAVAILABLE, "fibonacci evidence not applicable for this scope/cutoff");
    }
  }

  // Cutoff.
  if (pa && fe) {
    if (cutoff != null && (pa.cutoff !== cutoff || fe.cutoff !== cutoff)) {
      add("MISMATCH", MIF_UCA_CUTOFF_MISMATCH, "source cutoffs differ from the unified cutoff", {
        pattern: pa.cutoff ?? null,
        fibonacci: fe.cutoff ?? null,
        unified: cutoff,
      });
    }
  }

  // Graph.
  if (pa && fe) {
    if (!pa.graphIdentity || !fe.graphIdentity || pa.graphIdentity !== fe.graphIdentity) {
      add("MISMATCH", MIF_UCA_GRAPH_MISMATCH, "canonical swing-graph identity differs or is missing", {
        pattern: pa.graphIdentity ?? null,
        fibonacci: fe.graphIdentity ?? null,
      });
    } else if (!pa.graphDigest || pa.graphDigest !== fe.graphDigest) {
      add("MISMATCH", MIF_UCA_GRAPH_MISMATCH, "canonical swing-graph content digest differs");
    }
  }

  // Quality binding.
  const qualityPatternRef = pattern.qualityRef;
  const qualityFibRef = fibonacci.qualityRef;
  if (pa && fe) {
    const pq = qualityPatternRef?.inputIdentity ?? null;
    const fq = qualityFibRef?.inputIdentity ?? null;
    const pqa = qualityPatternRef?.assessmentId ?? null;
    const fqa = qualityFibRef?.assessmentId ?? null;
    if (
      !pq || !fq || pq !== fq || !pqa || !fqa || pqa !== fqa
      || contentDigest(pa.quality) !== contentDigest(qualityPatternRef)
      || contentDigest(fe.quality) !== contentDigest(qualityFibRef)
    ) {
      add("MISMATCH", MIF_UCA_QUALITY_BINDING_MISMATCH, "source quality inputIdentity/assessmentId do not bind to one quality assessment", {
        patternInput: pq,
        fibonacciInput: fq,
      });
    }
    if (qualityFibRef?.status !== "VALID") {
      add("UNAVAILABLE", MIF_UCA_AUTHORITY_UNAVAILABLE, "Fibonacci quality status is not VALID");
    }
  }
  if (input.sharedCanonicalSnapshotIdentity != null && String(input.sharedCanonicalSnapshotIdentity).trim()) {
    const shared = String(input.sharedCanonicalSnapshotIdentity).trim();
    const known = new Set([qualityPatternRef?.inputIdentity, qualityFibRef?.inputIdentity, pa?.graphIdentity].filter(Boolean));
    if (!known.has(shared)) {
      add("MISMATCH", MIF_UCA_SNAPSHOT_MISMATCH, "sharedCanonicalSnapshotIdentity does not match the joined quality or graph identity");
    }
  }

  // Server.
  if (fe) {
    const server = (fe.server ?? "").trim();
    if (!server) {
      add("UNAVAILABLE", MIF_UCA_AUTHORITY_UNAVAILABLE, "broker server identity unavailable");
    } else if (input.expectedServer != null && String(input.expectedServer).trim() !== server) {
      add("MISMATCH", MIF_UCA_SERVER_MISMATCH, "broker server differs from the expected server", {
        fibonacci: server,
        expected: String(input.expectedServer).trim(),
      });
    }
  }

  // Instrument metadata.
  const pi = pattern.instrument;
  const fi = fibonacci.instrument;
  if (pa && fe) {
    if (!pi || !fi) {
      add("UNAVAILABLE", MIF_UCA_AUTHORITY_UNAVAILABLE, "instrument metadata unavailable on a source");
    } else if (
      pi.providerSymbol !== fi.providerSymbol
      || pi.digits !== fi.digits
      || pi.point !== fi.point
      || pi.tickSize !== fi.tickSize
      || pi.catalogVersion !== fi.catalogVersion
    ) {
      add("MISMATCH", MIF_UCA_INSTRUMENT_MISMATCH, "instrument metadata differs between sources");
    }
  }

  // Usable time.
  let fibonacciUsableUtc: number | null = null;
  if (fe && Array.isArray(fe.anchors) && fe.anchors.length > 0) {
    for (const a of fe.anchors) {
      if (typeof a.usableUtc === "number" && Number.isFinite(a.usableUtc)) {
        fibonacciUsableUtc = Math.max(fibonacciUsableUtc ?? 0, a.usableUtc);
      }
    }
  }
  if (fe?.eligible && (fibonacciUsableUtc == null || (cutoff != null && fibonacciUsableUtc > cutoff))) {
    add("UNAVAILABLE", MIF_UCA_AUTHORITY_UNAVAILABLE, "Fibonacci usable time unavailable or after cutoff");
  }

  const kind: SourceJoinResult["kind"] = mismatch.size ? "MISMATCH" : unavailable.size ? "UNAVAILABLE" : "OK";
  const eligible = kind === "OK";
  const patternUsable = pa?.usableUtc ?? null;
  const usableUtc = eligible
    ? (patternUsable == null ? fibonacciUsableUtc : Math.max(patternUsable, fibonacciUsableUtc ?? 0))
    : null;
  const reasons = [...new Set([...mismatch, ...unavailable])].sort();
  const authority: MifUnifiedAuthority = {
    eligible,
    scope: eligible ? scope : "NOT_ELIGIBLE",
    cutoffUtcSec: cutoff,
    currentPublicationEligible: eligible && scope === "LIVE_CURRENT",
    reasons,
    graphIdentity: pa?.graphIdentity ?? fe?.graphIdentity ?? null,
    qualityInputIdentity: qualityFibRef?.inputIdentity ?? qualityPatternRef?.inputIdentity ?? null,
    qualityAssessmentId: qualityFibRef?.assessmentId ?? qualityPatternRef?.assessmentId ?? null,
    server: fe?.server ?? null,
    patternAuthorityId: pa?.assessmentId ?? null,
    fibonacciEvidenceId: fe?.assessmentId ?? null,
    fibonacciImpulseId: fe?.impulseId ?? null,
    usableUtc,
  };
  return { authority, kind, findings, cutoff, fibonacciUsableUtc, impulseId: fe?.impulseId ?? null };
}
