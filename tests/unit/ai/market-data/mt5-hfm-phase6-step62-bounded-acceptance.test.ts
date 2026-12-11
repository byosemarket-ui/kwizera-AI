/**
 * Phase 6 Step 6.2 bounded acceptance — current-observation admission,
 * revision provenance, tip withholding, and B9 contract gates.
 */
import { describe, expect, it } from "vitest";
import {
  admitNumericalObservations,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/numerical-admission.js";
import { assessMifMomentum } from "../../../../ai/market-data/mt5-hfm/mif/analysis/momentum/assess-momentum.js";
import { assessMifPriceDisplacement } from "../../../../ai/market-data/mt5-hfm/mif/analysis/price-displacement/assess-price-displacement.js";
import { assessMifDataIntegrity } from "../../../../ai/market-data/mt5-hfm/mif/quality/assess-data-integrity.js";
import { computeObservationRevisionKey } from "../../../../ai/market-data/mt5-hfm/mif/analysis/observation-identity.js";
import {
  MIF_PROVIDER_ID,
  mifMomentumExpansionDetector,
  type MifCanonicalCandle,
  type MifDetectionEvidenceRef,
  type MifOpportunityDetectionContext,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import type { MifCanonicalCandle as Candle } from "../../../../ai/market-data/mt5-hfm/mif/canonical/candle.js";

const STEP = 3600;
const T0 = 1_700_000_000;

function closedBar(
  i: number,
  open: number,
  high: number,
  low: number,
  close: number,
  overrides: Partial<Candle> = {},
): Candle {
  const openTimeSec = T0 + i * STEP;
  return {
    providerId: "HFM_MT5",
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    openTimeSec,
    openTimeUtc: openTimeSec,
    closeTimeSec: openTimeSec + STEP,
    open,
    high,
    low,
    close,
    tickVolume: 10 + i,
    realVolume: null,
    spread: 2,
    candleState: "CLOSED",
    validationStatus: "ok",
    provenance: "native",
    timebase: "UTC",
    timestampNormalizationStatus: "NORMALIZED",
    availableAtUtcSec: openTimeSec + STEP,
    brokerUtcOffsetSec: 0,
    ...overrides,
  } as Candle;
}

function rising(n: number): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < n; i++) {
    const open = 100 + i * 0.2;
    const close = open + 0.15;
    out.push(closedBar(i, open, close + 0.05, open - 0.05, close));
  }
  return out;
}

function quality(candles: Candle[]) {
  const integrity = assessMifDataIntegrity({
    candles,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    assessmentTimestamp: new Date((candles.at(-1)!.closeTimeSec! + STEP) * 1000).toISOString(),
  });
  return { kind: "step1-data-integrity" as const, assessment: integrity };
}

describe("P6-S62 bounded acceptance — current observation admission", () => {
  it("eligible impulse at N-1 then CLOSED N missing availability → CURRENT_OBSERVATION_WITHHELD", () => {
    const series = rising(40);
    const tip = series[series.length - 1]!;
    series[series.length - 1] = {
      ...tip,
      availableAtUtcSec: null,
      availableAt: null,
    } as Candle;
    const asOf = tip.closeTimeSec! + 60;
    const r = admitNumericalObservations({
      candles: series,
      timeframe: "H1",
      consumerAsOfSec: asOf,
      mode: "strict",
      providerSymbol: "XAUUSD",
      requiredClosedDepth: 32,
    });
    expect(r.withholdingReasons).toContain("MISSING_REVISION_AVAILABILITY");
    expect(r.withholdingReasons).toContain("CURRENT_OBSERVATION_WITHHELD");
    expect(r.strictConfirmedEligible).toBe(false);
    expect(r.admitted.every((c) => c.openTimeSec !== tip.openTimeSec)).toBe(true);
    const mom = assessMifMomentum({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: new Date(asOf * 1000).toISOString(),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(mom.confirmedEligible).toBe(false);
  });

  it("same scenario with unsupported comparable closure withholds current tip", () => {
    const series = rising(40);
    const tip = series[series.length - 1]!;
    series[series.length - 1] = {
      ...tip,
      timestampNormalizationStatus: "CONTRADICTORY",
      closeTimeSec: null,
    } as Candle;
    const asOf = tip.openTimeSec + STEP + 60;
    const r = admitNumericalObservations({
      candles: series,
      timeframe: "H1",
      consumerAsOfSec: asOf,
      mode: "strict",
      providerSymbol: "XAUUSD",
    });
    expect(
      r.withholdingReasons.some((x) =>
        x === "NON_AUTHORITATIVE_CLOSE"
        || x === "CONTRADICTORY_NORMALIZATION"
        || x === "CURRENT_OBSERVATION_WITHHELD",
      ),
    ).toBe(true);
    expect(r.strictConfirmedEligible).toBe(false);
  });

  it("legitimate historical cutoff before N keeps older series eligible", () => {
    const series = rising(40);
    const prior = series[series.length - 2]!;
    // Cutoff after prior close but before tip open → tip is FUTURE_OPEN, not current-withheld.
    const asOf = prior.closeTimeSec!;
    const tipOpenUtc = series[series.length - 1]!.openTimeUtc!;
    expect(tipOpenUtc).toBeGreaterThan(asOf);
    const r = admitNumericalObservations({
      candles: series,
      timeframe: "H1",
      consumerAsOfSec: asOf,
      mode: "strict",
      providerSymbol: "XAUUSD",
    });
    expect(r.withholdingReasons).toContain("FUTURE_OPEN");
    expect(r.withholdingReasons).not.toContain("CURRENT_OBSERVATION_WITHHELD");
    expect(r.strictConfirmedEligible).toBe(true);
    expect(r.admitted.at(-1)!.openTimeSec).toBe(prior.openTimeSec);
  });

  it("same timestamp/OHLC with different availability lineage conflicts", () => {
    const a = closedBar(5, 100, 101, 99, 100.5);
    const b = {
      ...a,
      availableAtUtcSec: a.availableAtUtcSec! + 120,
      availableAt: new Date((a.availableAtUtcSec! + 120) * 1000).toISOString(),
    } as Candle;
    const r = admitNumericalObservations({
      candles: [a, b],
      timeframe: "H1",
      consumerAsOfSec: b.availableAtUtcSec! + 10,
      mode: "strict",
      providerSymbol: "XAUUSD",
    });
    expect(r.withholdingReasons).toContain("CONFLICTING_REVISION_AUTHORITY");
    expect(r.admitted).toHaveLength(0);
    expect(r.strictConfirmedEligible).toBe(false);
  });

  it("gap inside required numerical dependency window beyond trailing-32 default depth", () => {
    const series = rising(40);
    // Insert a gap early enough that a 32-bar window would miss it if window were too short,
    // but dependency depth 36 must catch it.
    const victim = series[series.length - 35]!;
    series[series.length - 35] = {
      ...victim,
      openTimeSec: victim.openTimeSec + STEP, // create duplicate step / skip — shift open forward
      openTimeUtc: victim.openTimeUtc! + STEP,
      closeTimeSec: victim.closeTimeSec! + STEP,
      availableAtUtcSec: victim.availableAtUtcSec! + STEP,
    } as Candle;
    // Fix subsequent bars to preserve order but leave a hole relative to step
    // Easier: remove one bar from middle of trailing 36.
    const gapped = [
      ...series.slice(0, series.length - 36),
      ...series.slice(series.length - 35),
    ];
    const asOf = gapped.at(-1)!.closeTimeSec! + 10;
    const r = admitNumericalObservations({
      candles: gapped,
      timeframe: "H1",
      consumerAsOfSec: asOf,
      mode: "strict",
      providerSymbol: "XAUUSD",
      requiredClosedDepth: 36,
    });
    expect(r.withholdingReasons).toContain("GAP_IN_REQUIRED_WINDOW");
    expect(r.strictConfirmedEligible).toBe(false);
  });

  it("identical repeated evaluation yields identical tip revision + eligibility", () => {
    const series = rising(40);
    const asOfIso = new Date((series.at(-1)!.closeTimeSec! + 10) * 1000).toISOString();
    const q = quality(series);
    const a = assessMifMomentum({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: asOfIso,
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    const b = assessMifMomentum({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: asOfIso,
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.sourceObservationRevisionKey).toBeTruthy();
    expect(a.sourceObservationRevisionKey).toBe(b.sourceObservationRevisionKey);
    expect(a.confirmedEligible).toBe(b.confirmedEligible);
    expect(a.inputIdentity).toBe(b.inputIdentity);
    expect(a.sourceObservationRevisionKey).not.toMatch(/^tipOpen:/);
  });
});

describe("P6-S62 bounded acceptance — revision / B9 contract", () => {
  const TIP = T0 + 40 * STEP;
  const REV = `exact-rev-${TIP}`;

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
      sourceInputIdentity: over.sourceInputIdentity ?? `${over.evidenceId}.input`,
      timeframe: over.timeframe ?? "M15",
      timeframeRole: over.timeframeRole ?? "OPPORTUNITY_STRATEGY",
      assessmentTimestamp: over.assessmentTimestamp ?? "2024-06-01T12:00:00.000Z",
      qualityStatus: over.qualityStatus ?? "VALID",
      candleState: over.candleState === undefined ? "CLOSED" : over.candleState,
      notes: over.notes,
      measurements: over.measurements,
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

  function ctx(evidence: MifDetectionEvidenceRef[]): MifOpportunityDetectionContext {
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
        regimeDirection: "UP",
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

  function a6(rev: string, contractId = "kwizera.mif.price-displacement.v1") {
    return ev({
      evidenceId: "me.displacement",
      family: "PRICE_DISPLACEMENT",
      sourceEngine: "mif-price-displacement",
      sourceContractId: contractId,
      sourceContractVersion: "1.1.0",
      sourceAssessmentId: "pd:ba",
      sourceInputIdentity: "pd-input-ba",
      notes:
        `kind=BULLISH_DISPLACEMENT;direction=UP;phase=DISPLACEMENT_CONFIRMED;expand=TRUE;magnitude=1.5;magnitudeUnit=body_atr;closeState=CLOSED;confirmed=TRUE;confirmedEligible=TRUE;dedicatedA6=TRUE;dedicatedNonStructural=TRUE;candleOnly=FALSE;engine=mif-price-displacement;contract=${contractId}@1.1.0`,
      measurements: [
        { id: "bodyAtr", name: "bodyAtr", value: 1.5, unit: "atr_ratio", note: null },
        { id: "magnitudeUnit", name: "magnitudeUnit", value: "body_atr", unit: null, note: null },
        { id: "direction", name: "direction", value: "UP", unit: null, note: null },
        { id: "displacementKind", name: "displacementKind", value: "BULLISH_DISPLACEMENT", unit: null, note: null },
        { id: "confirmed", name: "confirmed", value: true, unit: null, note: null },
        { id: "confirmedEligible", name: "confirmedEligible", value: true, unit: null, note: null },
        { id: "tipOpenTimeSec", name: "tipOpenTimeSec", value: TIP, unit: "unix_sec", note: null },
        { id: "observationRevisionKey", name: "observationRevisionKey", value: rev, unit: null, note: null },
      ],
    });
  }

  function a5(rev: string) {
    return ev({
      evidenceId: "me.momentum",
      family: "MOMENTUM",
      sourceEngine: "mif-momentum",
      sourceContractId: "kwizera.mif.momentum.v1",
      sourceContractVersion: "1.1.0",
      sourceAssessmentId: "mo:ba",
      sourceInputIdentity: "mo-input-ba",
      notes:
        "direction=UP;phase=EXPANDING;confirmedEligible=TRUE;dedicatedA5=TRUE;conflictingIndicators=FALSE;fabricated=FALSE;engine=mif-momentum;contract=kwizera.mif.momentum.v1@1.1.0",
      measurements: [
        { id: "direction", name: "direction", value: "UP", unit: null, note: null },
        { id: "phase", name: "phase", value: "EXPANDING", unit: null, note: null },
        { id: "confirmedEligible", name: "confirmedEligible", value: true, unit: null, note: null },
        { id: "tipOpenTimeSec", name: "tipOpenTimeSec", value: TIP, unit: "unix_sec", note: null },
        { id: "observationRevisionKey", name: "observationRevisionKey", value: rev, unit: null, note: null },
      ],
    });
  }

  it("rejects tipOpen alias revision even with dedicated engines", () => {
    const r = mifMomentumExpansionDetector.evaluate(
      ctx([a6(`tipOpen:${TIP}`), a5(`tipOpen:${TIP}`), ...common]),
    );
    expect(r.candidate).toBeNull();
  });

  it("rejects missing revision and test contract id", () => {
    const bad = a6(REV, "kwizera.mif.test.v1");
    const r = mifMomentumExpansionDetector.evaluate(ctx([bad, a5(REV), ...common]));
    expect(r.candidate).toBeNull();
  });

  it("rejects conflicting A5/A6 revisions", () => {
    const r = mifMomentumExpansionDetector.evaluate(
      ctx([a6(REV), a5(`${REV}-other`), ...common]),
    );
    expect(r.candidate).toBeNull();
    expect(r.diagnostics).toMatch(/revision/i);
  });

  it("accepts matching exact revisions with production contracts", () => {
    const r = mifMomentumExpansionDetector.evaluate(ctx([a6(REV), a5(REV), ...common]));
    expect(r.candidate?.direction).toBe("BUY");
    expect(r.candidate?.status).toBe("DETECTED");
  });

  it("producer pipeline publishes non-alias observationRevisionKey", () => {
    const candles = rising(85) as MifCanonicalCandle[];
    // Ensure authority fields compatible with pipeline candle type via assess path.
    const asOf = new Date((candles.at(-1)!.closeTimeSec! + STEP) * 1000).toISOString();
    const mom = assessMifMomentum({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(candles as Candle[]),
      assessmentTimestamp: asOf,
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    const pd = assessMifPriceDisplacement({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(candles as Candle[]),
      assessmentTimestamp: asOf,
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(mom.sourceObservationRevisionKey).toBeTruthy();
    expect(mom.sourceObservationRevisionKey).not.toMatch(/^tipOpen:/);
    expect(pd.sourceObservationRevisionKey).toBeTruthy();
    expect(pd.sourceObservationRevisionKey).not.toMatch(/^tipOpen:/);
    const tip = candles.filter((c) => c.candleState === "CLOSED").at(-1)!;
    const expected = computeObservationRevisionKey({
      time: tip.openTimeSec,
      open: tip.open,
      high: tip.high,
      low: tip.low,
      close: tip.close,
      candleState: tip.candleState,
      availableAtUtcSec: tip.availableAtUtcSec ?? null,
      availableAt: tip.availableAt ?? null,
      openTimeUtc: tip.openTimeUtc ?? null,
      brokerUtcOffsetSec: tip.brokerUtcOffsetSec ?? null,
      timestampNormalizationStatus: tip.timestampNormalizationStatus ?? null,
      timebase: tip.timebase ?? null,
    });
    expect(mom.sourceObservationRevisionKey).toBe(expected);
  });
});
