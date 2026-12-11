/**
 * Phase 6 Step 6.2 — B9 strict dedicated A5/A6 qualification + phase distinction.
 * Hand-authored evidence tests validate detector contract; genuine pipeline tests are separate.
 */
import { describe, expect, it } from "vitest";
import {
  MIF_PROVIDER_ID,
  mifMomentumExpansionDetector,
  type MifDetectionEvidenceRef,
  type MifOpportunityDetectionContext,
} from "../../../../ai/market-data/mt5-hfm/mif/index";

const TIP = 1_700_000_000 + 40 * 3600;

function ev(
  over: Partial<MifDetectionEvidenceRef> & Pick<MifDetectionEvidenceRef, "evidenceId" | "family">,
): MifDetectionEvidenceRef {
  return {
    evidenceId: over.evidenceId,
    family: over.family,
    presence: over.presence ?? "PRESENT",
    sourceEngine: over.sourceEngine ?? "test",
    sourceContractId: over.sourceContractId ?? "kwizera.mif.test.v1",
    sourceContractVersion: over.sourceContractVersion ?? "1.0.0",
    sourcePolicyVersion: over.sourcePolicyVersion ?? "1.0.0",
    sourceAssessmentId: over.sourceAssessmentId ?? `${over.evidenceId}.src`,
    sourceInputIdentity:
      over.sourceInputIdentity === undefined
        ? `${over.evidenceId}.input`
        : over.sourceInputIdentity,
    timeframe: over.timeframe ?? "M15",
    timeframeRole: over.timeframeRole ?? "OPPORTUNITY_STRATEGY",
    assessmentTimestamp: over.assessmentTimestamp ?? "2024-06-01T12:00:00.000Z",
    qualityStatus: over.qualityStatus ?? "VALID",
    candleState: over.candleState === undefined ? "CLOSED" : over.candleState,
    notes: over.notes,
    measurements: over.measurements,
  };
}

function ctx(
  evidence: MifDetectionEvidenceRef[],
  regimeDirection: "UP" | "DOWN" = "UP",
): MifOpportunityDetectionContext {
  return {
    contextVersion: "1.0.0",
    providerId: MIF_PROVIDER_ID,
    providerSymbol: "XAUUSD",
    instrument: null,
    assessmentTimestamp: "2024-06-01T12:00:00.000Z",
    timebase: "BROKER_SERVER",
    dataQualityStatus: "VALID",
    availableTimeframeRoles: [
      "OPPORTUNITY_STRATEGY",
      "PRIMARY_DIRECTION",
      "INTERMEDIATE_STRUCTURE",
      "SETUP_DEVELOPMENT",
      "LOWER_TIMEFRAME_CONFIRMATION",
    ],
    evidence,
    evidenceSummary: {
      providerSymbol: "XAUUSD",
      dataQualityStatus: "VALID",
      regimeDirection,
      regimeStructure: "TRENDING",
      regimeVolatility: "HIGH",
      availableTimeframeRoles: ["OPPORTUNITY_STRATEGY", "PRIMARY_DIRECTION"],
      evidence: evidence.map((e) => ({
        evidenceId: e.evidenceId,
        family: e.family,
        presence: e.presence,
        qualityStatus: e.qualityStatus,
        closedCandleSatisfied: e.candleState === "CLOSED",
        sourceAssessmentId: e.sourceAssessmentId,
        sourceContractId: e.sourceContractId,
      })),
    },
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalDetectionContextOnly: true,
  };
}

const common = [
  ev({ evidenceId: "me.vol", family: "VOLATILITY", notes: "volState=HIGH;expand=TRUE" }),
  ev({
    evidenceId: "me.regime",
    family: "MARKET_REGIME",
    candleState: null,
    notes: "structure=TRENDING;direction=UP",
  }),
  ev({ evidenceId: "me.quality", family: "DATA_QUALITY", candleState: null }),
  ev({ evidenceId: "me.candle", family: "CANDLE_CONFIRMATION", notes: "closeState=CLOSED" }),
  ev({ evidenceId: "me.mtf", family: "MULTI_TIMEFRAME_RELATIONSHIP", notes: "relation=ALIGNMENT" }),
];

function bullA6(extra = "") {
  return ev({
    evidenceId: "me.displacement",
    family: "PRICE_DISPLACEMENT",
    sourceEngine: "mif-price-displacement",
    sourceContractId: "kwizera.mif.price-displacement.v1",
    sourceContractVersion: "1.1.0",
    sourceAssessmentId: "pd:bull",
    sourceInputIdentity: "pd-input-bull",
    notes:
      `kind=BULLISH_DISPLACEMENT;direction=UP;phase=DISPLACEMENT_CONFIRMED;expand=TRUE;atrExpand=TRUE;magnitude=1.5;magnitudeUnit=body_atr;closeState=CLOSED;confirmed=TRUE;confirmedEligible=TRUE;dedicatedA6=TRUE;dedicatedNonStructural=TRUE;candleOnly=FALSE;engine=mif-price-displacement;openTimeSec=${TIP};observationRevisionKey=exact-rev-${TIP};contract=kwizera.mif.price-displacement.v1@1.1.0;${extra}`,
    measurements: [
      { id: "bodyAtr", name: "bodyAtr", value: 1.5, unit: "atr_ratio", note: null },
      { id: "magnitudeUnit", name: "magnitudeUnit", value: "body_atr", unit: null, note: null },
      { id: "direction", name: "direction", value: "UP", unit: null, note: null },
      { id: "displacementKind", name: "displacementKind", value: "BULLISH_DISPLACEMENT", unit: null, note: null },
      { id: "confirmed", name: "confirmed", value: true, unit: null, note: null },
      { id: "confirmedEligible", name: "confirmedEligible", value: true, unit: null, note: null },
      { id: "tipOpenTimeSec", name: "tipOpenTimeSec", value: TIP, unit: "unix_sec", note: null },
      {
        id: "observationRevisionKey",
        name: "observationRevisionKey",
        value: `exact-rev-${TIP}`,
        unit: null,
        note: null,
      },
    ],
  });
}

function bearA6() {
  return ev({
    evidenceId: "me.displacement",
    family: "PRICE_DISPLACEMENT",
    sourceEngine: "mif-price-displacement",
    sourceContractId: "kwizera.mif.price-displacement.v1",
    sourceContractVersion: "1.1.0",
    sourceAssessmentId: "pd:bear",
    sourceInputIdentity: "pd-input-bear",
    notes:
      `kind=BEARISH_DISPLACEMENT;direction=DOWN;phase=DISPLACEMENT_CONFIRMED;expand=TRUE;magnitude=1.6;magnitudeUnit=body_atr;closeState=CLOSED;confirmed=TRUE;confirmedEligible=TRUE;dedicatedA6=TRUE;dedicatedNonStructural=TRUE;candleOnly=FALSE;engine=mif-price-displacement;openTimeSec=${TIP};observationRevisionKey=exact-rev-${TIP};contract=kwizera.mif.price-displacement.v1@1.1.0`,
    measurements: [
      { id: "bodyAtr", name: "bodyAtr", value: 1.6, unit: "atr_ratio", note: null },
      { id: "magnitudeUnit", name: "magnitudeUnit", value: "body_atr", unit: null, note: null },
      { id: "direction", name: "direction", value: "DOWN", unit: null, note: null },
      { id: "displacementKind", name: "displacementKind", value: "BEARISH_DISPLACEMENT", unit: null, note: null },
      { id: "confirmed", name: "confirmed", value: true, unit: null, note: null },
      { id: "confirmedEligible", name: "confirmedEligible", value: true, unit: null, note: null },
      { id: "tipOpenTimeSec", name: "tipOpenTimeSec", value: TIP, unit: "unix_sec", note: null },
      {
        id: "observationRevisionKey",
        name: "observationRevisionKey",
        value: `exact-rev-${TIP}`,
        unit: null,
        note: null,
      },
    ],
  });
}

function bullA5(phase = "EXPANDING") {
  return ev({
    evidenceId: "me.momentum",
    family: "MOMENTUM",
    sourceEngine: "mif-momentum",
    sourceContractId: "kwizera.mif.momentum.v1",
    sourceContractVersion: "1.1.0",
    sourceAssessmentId: "mo:bull",
    sourceInputIdentity: "mo-input-bull",
    notes:
      `direction=UP;phase=${phase};confirmedEligible=TRUE;dedicatedA5=TRUE;conflictingIndicators=FALSE;fabricated=FALSE;tipOpenTimeSec=${TIP};observationRevisionKey=exact-rev-${TIP};engine=mif-momentum;contract=kwizera.mif.momentum.v1@1.1.0`,
    measurements: [
      { id: "direction", name: "direction", value: "UP", unit: null, note: null },
      { id: "phase", name: "phase", value: phase, unit: null, note: null },
      { id: "confirmedEligible", name: "confirmedEligible", value: true, unit: null, note: null },
      { id: "tipOpenTimeSec", name: "tipOpenTimeSec", value: TIP, unit: "unix_sec", note: null },
      {
        id: "observationRevisionKey",
        name: "observationRevisionKey",
        value: `exact-rev-${TIP}`,
        unit: null,
        note: null,
      },
    ],
  });
}

function bearA5() {
  return ev({
    evidenceId: "me.momentum",
    family: "MOMENTUM",
    sourceEngine: "mif-momentum",
    sourceContractId: "kwizera.mif.momentum.v1",
    sourceContractVersion: "1.1.0",
    sourceAssessmentId: "mo:bear",
    sourceInputIdentity: "mo-input-bear",
    notes:
      `direction=DOWN;phase=EXPANDING;confirmedEligible=TRUE;dedicatedA5=TRUE;conflictingIndicators=FALSE;fabricated=FALSE;tipOpenTimeSec=${TIP};observationRevisionKey=exact-rev-${TIP};engine=mif-momentum;contract=kwizera.mif.momentum.v1@1.1.0`,
    measurements: [
      { id: "direction", name: "direction", value: "DOWN", unit: null, note: null },
      { id: "phase", name: "phase", value: "EXPANDING", unit: null, note: null },
      { id: "confirmedEligible", name: "confirmedEligible", value: true, unit: null, note: null },
      { id: "tipOpenTimeSec", name: "tipOpenTimeSec", value: TIP, unit: "unix_sec", note: null },
      {
        id: "observationRevisionKey",
        name: "observationRevisionKey",
        value: `exact-rev-${TIP}`,
        unit: null,
        note: null,
      },
    ],
  });
}

describe("P6-S62 B9 strict qualification", () => {
  it("BUY when dedicated A5 EXPANDING + A6 confirmed", () => {
    const r = mifMomentumExpansionDetector.evaluate(ctx([bullA6(), bullA5(), ...common]));
    expect(r.candidate?.direction).toBe("BUY");
    expect(r.candidate?.status).toBe("DETECTED");
    expect(r.candidate?.detectorId).toBe("mif.detector.momentum-expansion");
  });

  it("SELL when dedicated A5 EXPANDING + A6 confirmed bearish", () => {
    const r = mifMomentumExpansionDetector.evaluate(
      ctx([bearA6(), bearA5(), ...common], "DOWN"),
    );
    expect(r.candidate?.direction).toBe("SELL");
  });

  it("rejects missing dedicated A5", () => {
    const r = mifMomentumExpansionDetector.evaluate(ctx([bullA6(), ...common]));
    expect(r.candidate).toBeNull();
    expect(r.diagnostics).toMatch(/dedicated mif-momentum|missing dedicated/i);
  });

  it("rejects missing sourceInputIdentity even with favorable notes", () => {
    const r = mifMomentumExpansionDetector.evaluate(
      ctx([
        bullA6(),
        ev({
          evidenceId: "me.momentum",
          family: "MOMENTUM",
          sourceEngine: "mif-momentum",
          sourceInputIdentity: null,
          notes:
            "direction=UP;phase=EXPANDING;confirmedEligible=TRUE;dedicatedA5=TRUE;rocMethod=percent_change;fabricated=FALSE",
        }),
        ...common,
      ]),
    );
    expect(r.candidate).toBeNull();
  });

  it("rejects WEAKENING A5 distinctly from EXHAUSTING (P06-F012)", () => {
    const weak = mifMomentumExpansionDetector.evaluate(
      ctx([bullA6(), bullA5("WEAKENING"), ...common]),
    );
    expect(weak.candidate).toBeNull();
    expect(weak.diagnostics).toMatch(/WEAKENING|MOMENTUM_WEAKENING|not EXPANDING/i);

    const exh = mifMomentumExpansionDetector.evaluate(
      ctx([bullA6(), bullA5("EXHAUSTING"), ...common]),
    );
    expect(exh.candidate).toBeNull();
    expect(exh.diagnostics).toMatch(/EXHAUSTING|not EXPANDING/i);
  });

  it("rejects opposing A5/A6 directions", () => {
    const r = mifMomentumExpansionDetector.evaluate(ctx([bullA6(), bearA5(), ...common]));
    expect(r.candidate).toBeNull();
    expect(r.diagnostics).toMatch(/opposing/i);
  });

  it("rejects regime proxy displacement (P06-F004)", () => {
    const r = mifMomentumExpansionDetector.evaluate(
      ctx([
        ev({
          evidenceId: "me.displacement",
          family: "PRICE_DISPLACEMENT",
          notes:
            "direction=UP;phase=EXPANDING;expand=TRUE;magnitude=1.5;closeState=CLOSED;PARTIAL from regime displacementAtr — dedicated engine unavailable",
        }),
        bullA5(),
        ...common,
      ]),
    );
    expect(r.candidate).toBeNull();
    expect(r.diagnostics).toMatch(/regime proxy|non-dedicated/i);
  });

  it("rejects NO_DISPLACEMENT large TR as expansion (P06-F020)", () => {
    const r = mifMomentumExpansionDetector.evaluate(
      ctx([
        ev({
          evidenceId: "me.displacement",
          family: "PRICE_DISPLACEMENT",
          sourceEngine: "mif-price-displacement",
          sourceContractId: "kwizera.mif.price-displacement.v1",
    sourceContractVersion: "1.1.0",
          sourceAssessmentId: "pd:none",
          sourceInputIdentity: "pd-none",
          notes:
            "direction=UP;phase=STABLE;atrExpand=TRUE;expand=FALSE;magnitude=2.5;magnitudeUnit=body_atr;closeState=CLOSED;confirmed=FALSE;confirmedEligible=TRUE;dedicatedA6=TRUE;candleOnly=FALSE;kind=NO_DISPLACEMENT;engine=mif-price-displacement",
          measurements: [
            { id: "bodyAtr", name: "bodyAtr", value: 2.5, unit: "atr_ratio", note: null },
            { id: "magnitudeUnit", name: "magnitudeUnit", value: "body_atr", unit: null, note: null },
            { id: "confirmed", name: "confirmed", value: false, unit: null, note: null },
            {
              id: "displacementKind",
              name: "displacementKind",
              value: "NO_DISPLACEMENT",
              unit: null,
              note: null,
            },
          ],
        }),
        bullA5(),
        ...common,
      ]),
    );
    expect(r.candidate).toBeNull();
  });

  it("rejects NaN / non-finite magnitude", () => {
    const r = mifMomentumExpansionDetector.evaluate(
      ctx([
        ev({
          ...bullA6(),
          notes: bullA6().notes,
          measurements: [
            { id: "bodyAtr", name: "bodyAtr", value: Number.NaN, unit: "atr_ratio", note: null },
            { id: "magnitudeUnit", name: "magnitudeUnit", value: "body_atr", unit: null, note: null },
            { id: "direction", name: "direction", value: "UP", unit: null, note: null },
            {
              id: "displacementKind",
              name: "displacementKind",
              value: "BULLISH_DISPLACEMENT",
              unit: null,
              note: null,
            },
            { id: "confirmed", name: "confirmed", value: true, unit: null, note: null },
            { id: "confirmedEligible", name: "confirmedEligible", value: true, unit: null, note: null },
            { id: "tipOpenTimeSec", name: "tipOpenTimeSec", value: TIP, unit: "unix_sec", note: null },
          ],
        }),
        bullA5(),
        ...common,
      ]),
    );
    expect(r.candidate).toBeNull();
  });
});
