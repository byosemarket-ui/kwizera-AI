/**
 * OD outcome reason codes — API/worker diagnostics only.
 */
import { describe, it, expect } from "vitest";
import {
  deriveMifOdOutcomeCode,
  MIF_OD_OUTCOME_CODES,
} from "../../../../ai/market-data/mt5-hfm/mif/production-integration/od-outcome";

describe("deriveMifOdOutcomeCode", () => {
  it("exposes a stable vocabulary", () => {
    expect(MIF_OD_OUTCOME_CODES).toContain("EMPTY_NO_SETUP");
    expect(MIF_OD_OUTCOME_CODES).toContain("REFUSED_E4_POLICY");
    expect(MIF_OD_OUTCOME_CODES).toContain("SOURCE_HISTORY_UNAVAILABLE");
  });

  it("maps healthy empty to EMPTY_NO_SETUP", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "OK_EMPTY_CANDIDATES",
        dataQualityStatus: "VALID",
        candidateCount: 0,
        dataQualityDiagnostics: null,
        e4PolicyDenied: false,
        warnings: [],
        errors: [],
      }),
    ).toBe("EMPTY_NO_SETUP");
  });

  it("maps WARNING empty to EMPTY_QUALITY_WARNING not DEGRADED refusal", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "OK_EMPTY_CANDIDATES",
        dataQualityStatus: "WARNING",
        candidateCount: 0,
        dataQualityDiagnostics: {
          dataQualityStatus: "WARNING",
          analysisStatusDriver: "ok",
          perTimeframe: [{ timeframe: "H1", integrityStatus: "WARNING", findingCodes: ["UNKNOWN_SESSION_GAP"] }],
          primaryFindingCodes: ["UNKNOWN_SESSION_GAP"],
          explanation: "warning",
          sessionCalendarAuthorityMissing: false,
          sessionGapClasses: ["HOLIDAY_OR_EARLY_CLOSE_UNKNOWN"],
        },
        warnings: [],
        errors: [],
      }),
    ).toBe("EMPTY_QUALITY_WARNING");
  });

  it("maps DEGRADED+CONFIRMED_MISSING empty to REFUSED_CONFIRMED_MISSING", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "OK_EMPTY_CANDIDATES",
        dataQualityStatus: "DEGRADED",
        candidateCount: 0,
        dataQualityDiagnostics: {
          dataQualityStatus: "DEGRADED",
          analysisStatusDriver: "degraded",
          perTimeframe: [{ timeframe: "H1", integrityStatus: "DEGRADED", findingCodes: ["CONFIRMED_MISSING"] }],
          primaryFindingCodes: ["CONFIRMED_MISSING"],
          explanation: "analytical refusal",
          sessionCalendarAuthorityMissing: false,
        },
        warnings: [],
        errors: [],
      }),
    ).toBe("REFUSED_CONFIRMED_MISSING");
  });

  it("maps DEGRADED without confirmed-missing to REFUSED_QUALITY_DEGRADED", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "OK_EMPTY_CANDIDATES",
        dataQualityStatus: "DEGRADED",
        candidateCount: 0,
        dataQualityDiagnostics: {
          dataQualityStatus: "DEGRADED",
          analysisStatusDriver: "degraded",
          perTimeframe: [],
          primaryFindingCodes: [],
          explanation: "degraded",
          sessionCalendarAuthorityMissing: false,
        },
        warnings: [],
        errors: [],
      }),
    ).toBe("REFUSED_QUALITY_DEGRADED");
  });

  it("maps e4PolicyDenied to REFUSED_E4_POLICY", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "FAILED_VALIDATION",
        dataQualityStatus: "BLOCKED",
        candidateCount: 0,
        dataQualityDiagnostics: null,
        e4PolicyDenied: true,
        e4Policy: {
          decision: "DISPLAY_ONLY",
          enforcementMode: "ENFORCEMENT_ENABLED",
          enforcementActive: true,
          reasonCodes: ["E4_POLICY_MIF_DISPLAY_ONLY"],
          userExplanation: "denied",
        },
        warnings: ["E4_POLICY_DENIED"],
        errors: [],
      }),
    ).toBe("REFUSED_E4_POLICY");
  });

  it("maps Phase 2 denial signals under e4 deny to REFUSED_PHASE2", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "FAILED_VALIDATION",
        dataQualityStatus: "BLOCKED",
        candidateCount: 0,
        dataQualityDiagnostics: null,
        e4PolicyDenied: true,
        e4Policy: {
          decision: "DISPLAY_ONLY",
          enforcementMode: "ENFORCEMENT_ENABLED",
          enforcementActive: true,
          reasonCodes: ["PHASE_2_NOT_APPROVED"],
          userExplanation: "phase2Approved=false",
        },
        warnings: ["E4_POLICY_DENIED"],
        errors: [],
      }),
    ).toBe("REFUSED_PHASE2");
  });

  it("maps INSUFFICIENT_EVIDENCE analysis status", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "INSUFFICIENT_EVIDENCE",
        dataQualityStatus: "WARNING",
        candidateCount: 0,
        dataQualityDiagnostics: null,
        warnings: [],
        errors: [],
      }),
    ).toBe("INSUFFICIENT_EVIDENCE");
  });

  it("does not let SOURCE_HISTORY_UNAVAILABLE independently refuse when VALID empty", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "OK_EMPTY_CANDIDATES",
        dataQualityStatus: "VALID",
        candidateCount: 0,
        dataQualityDiagnostics: {
          dataQualityStatus: "VALID",
          analysisStatusDriver: "ok",
          perTimeframe: [],
          primaryFindingCodes: ["SOURCE_HISTORY_UNAVAILABLE"],
          explanation: "diagnostic only",
          sessionCalendarAuthorityMissing: false,
        },
        warnings: [],
        errors: [],
      }),
    ).toBe("EMPTY_NO_SETUP");
  });

  it("maps non-empty candidates to OK_WITH_CANDIDATES", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "OK",
        dataQualityStatus: "VALID",
        candidateCount: 2,
        dataQualityDiagnostics: null,
        warnings: [],
        errors: [],
      }),
    ).toBe("OK_WITH_CANDIDATES");
  });

  it("keeps safety-facing empty results distinct from WORKER_FAILED", () => {
    const code = deriveMifOdOutcomeCode({
      analysisStatus: "OK_EMPTY_CANDIDATES",
      dataQualityStatus: "VALID",
      candidateCount: 0,
      dataQualityDiagnostics: null,
      warnings: [],
      errors: [],
    });
    expect(code).not.toBe("WORKER_FAILED");
  });
});
