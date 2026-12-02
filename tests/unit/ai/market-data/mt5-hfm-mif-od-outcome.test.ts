/**
 * OD outcome reason codes — API/worker diagnostics only.
 * Phase 4: REFUSED_PHASE2 requires authoritative phase2GateDecision === "DENIED".
 */
import { describe, it, expect } from "vitest";
import {
  buildMifOdGateAttribution,
  deriveMifOdOutcomeCode,
  MIF_OD_OUTCOME_CODES,
  resolveMifPhase2GateDecision,
} from "../../../../ai/market-data/mt5-hfm/mif/production-integration/od-outcome";

const e4DeniedWire = {
  decision: "DISPLAY_ONLY",
  enforcementMode: "ENFORCEMENT_ENABLED",
  enforcementActive: true,
  reasonCodes: ["E4_POLICY_MIF_DISPLAY_ONLY"],
  userExplanation: "denied",
} as const;

describe("deriveMifOdOutcomeCode", () => {
  it("exposes a stable vocabulary", () => {
    expect(MIF_OD_OUTCOME_CODES).toContain("EMPTY_NO_SETUP");
    expect(MIF_OD_OUTCOME_CODES).toContain("REFUSED_E4_POLICY");
    expect(MIF_OD_OUTCOME_CODES).toContain("REFUSED_PHASE2");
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
        phase2GateDecision: "ALLOWED",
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

  it("Test1: E4-only denial with Phase 2 ALLOWED → REFUSED_E4_POLICY", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "FAILED_VALIDATION",
        dataQualityStatus: "BLOCKED",
        candidateCount: 0,
        dataQualityDiagnostics: null,
        e4PolicyDenied: true,
        phase2GateDecision: "ALLOWED",
        e4Policy: { ...e4DeniedWire },
        warnings: ["E4_POLICY_DENIED"],
        errors: [],
      }),
    ).toBe("REFUSED_E4_POLICY");
  });

  it("Test2: E4 denial with Phase 2 NOT_EVALUATED → REFUSED_E4_POLICY", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "FAILED_VALIDATION",
        dataQualityStatus: "BLOCKED",
        candidateCount: 0,
        dataQualityDiagnostics: null,
        e4PolicyDenied: true,
        phase2GateDecision: "NOT_EVALUATED",
        e4Policy: { ...e4DeniedWire },
        warnings: ["E4_POLICY_DENIED"],
        errors: [],
      }),
    ).toBe("REFUSED_E4_POLICY");
  });

  it("Test2b: E4 denial with Phase 2 null/missing → REFUSED_E4_POLICY (not invented Phase 2)", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "FAILED_VALIDATION",
        dataQualityStatus: "BLOCKED",
        candidateCount: 0,
        dataQualityDiagnostics: null,
        e4PolicyDenied: true,
        phase2GateDecision: null,
        e4Policy: { ...e4DeniedWire },
        warnings: ["E4_POLICY_DENIED"],
        errors: [],
      }),
    ).toBe("REFUSED_E4_POLICY");
  });

  it("Test3: E4 denial with misleading Phase 2 text does not emit REFUSED_PHASE2", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "FAILED_VALIDATION",
        dataQualityStatus: "BLOCKED",
        candidateCount: 0,
        dataQualityDiagnostics: null,
        e4PolicyDenied: true,
        phase2GateDecision: "NOT_EVALUATED",
        e4Policy: {
          decision: "DISPLAY_ONLY",
          enforcementMode: "ENFORCEMENT_ENABLED",
          enforcementActive: true,
          reasonCodes: ["PHASE_2_NOT_APPROVED", "E4_POLICY_MIF_DISPLAY_ONLY"],
          userExplanation: "phase2Approved=false approvedForAiReasoning=false",
        },
        warnings: ["E4_POLICY_DENIED", "PHASE_2 mention only"],
        errors: ["approvedForAiReasoning=false"],
      }),
    ).toBe("REFUSED_E4_POLICY");
  });

  it("Test4: independent Phase 2-only denial → REFUSED_PHASE2", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "FAILED_VALIDATION",
        dataQualityStatus: "BLOCKED",
        candidateCount: 0,
        dataQualityDiagnostics: null,
        e4PolicyDenied: false,
        phase2GateDecision: "DENIED",
        e4Policy: null,
        warnings: [],
        errors: [],
      }),
    ).toBe("REFUSED_PHASE2");
  });

  it("Test5: simultaneous denial → REFUSED_PHASE2 primary with dual facts preserved", () => {
    const input = {
      analysisStatus: "FAILED_VALIDATION" as const,
      dataQualityStatus: "BLOCKED" as const,
      candidateCount: 0,
      dataQualityDiagnostics: null,
      e4PolicyDenied: true,
      phase2GateDecision: "DENIED" as const,
      e4Policy: { ...e4DeniedWire },
      warnings: ["E4_POLICY_DENIED"],
      errors: [],
    };
    expect(deriveMifOdOutcomeCode(input)).toBe("REFUSED_PHASE2");
    const attr = buildMifOdGateAttribution(input);
    expect(attr.simultaneousDenial).toBe(true);
    expect(attr.phase2GateDecision).toBe("DENIED");
    expect(attr.e4PolicyDenied).toBe(true);
    expect(attr.primaryOutcomePrecedence).toBe("phase2_over_e4_when_both_denied");
  });

  it("Test6: no denial continues existing outcome derivation (EMPTY_NO_SETUP)", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "OK_EMPTY_CANDIDATES",
        dataQualityStatus: "VALID",
        candidateCount: 0,
        dataQualityDiagnostics: null,
        e4PolicyDenied: false,
        phase2GateDecision: "ALLOWED",
        warnings: [],
        errors: [],
      }),
    ).toBe("EMPTY_NO_SETUP");
  });

  it("Test7: unavailable Phase 2 is not denial when E4 allowed", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "OK_EMPTY_CANDIDATES",
        dataQualityStatus: "VALID",
        candidateCount: 0,
        dataQualityDiagnostics: null,
        e4PolicyDenied: false,
        phase2GateDecision: "NOT_EVALUATED",
        warnings: ["PHASE_2 text must not matter"],
        errors: ["phase2Approved=false"],
      }),
    ).toBe("EMPTY_NO_SETUP");
  });

  it("Test8: INSUFFICIENT_EVIDENCE analysis status", () => {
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

  it("Test8: SOURCE_HISTORY_UNAVAILABLE does not independently refuse when VALID empty", () => {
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

  it("Test8: non-empty candidates to OK_WITH_CANDIDATES", () => {
    expect(
      deriveMifOdOutcomeCode({
        analysisStatus: "OK",
        dataQualityStatus: "VALID",
        candidateCount: 2,
        dataQualityDiagnostics: null,
        phase2GateDecision: "ALLOWED",
        e4PolicyDenied: false,
        warnings: [],
        errors: [],
      }),
    ).toBe("OK_WITH_CANDIDATES");
  });

  it("Test8: keeps safety-facing empty results distinct from WORKER_FAILED", () => {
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

  it("resolveMifPhase2GateDecision never treats missing as DENIED", () => {
    expect(resolveMifPhase2GateDecision(null)).toBe("NOT_EVALUATED");
    expect(resolveMifPhase2GateDecision(undefined)).toBe("NOT_EVALUATED");
    expect(resolveMifPhase2GateDecision("ALLOWED")).toBe("ALLOWED");
    expect(resolveMifPhase2GateDecision("DENIED")).toBe("DENIED");
  });
});
