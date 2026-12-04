/**
 * Step 10 MS-004 — STRUCTURE_EVENT timestamp lineage (UME adapter).
 * eventTime = breakOpenTimeSec (Unix seconds → ISO UTC)
 * observedAt = assessmentTimestamp
 * confirmationTime measurement from level swing confirmedAtOpenTimeSec when available
 */
import { describe, it, expect } from "vitest";
import {
  adaptMarketStructureToEvidence,
  unixSecondsToIsoUtc,
} from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/adapters/from-structure.js";
import type { MifMarketStructureAssessment } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/types.js";
import {
  MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
  MIF_MARKET_STRUCTURE_CONTRACT_ID,
  MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/contracts.js";

const ASSESSMENT_TS = "2024-06-15T12:00:00.000Z";
const BREAK_SEC = 1_700_000_000; // 2023-11-14T22:13:20.000Z
const CONFIRM_SEC = 1_699_992_800;

function baseAssessment(
  overrides: Partial<MifMarketStructureAssessment> = {},
): MifMarketStructureAssessment {
  return {
    contractId: MIF_MARKET_STRUCTURE_CONTRACT_ID,
    contractVersion: MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
    scope: "phase5d6-market-structure",
    assessmentId: "ms:test-ms004",
    inputIdentity: "identity-ms004",
    providerId: "HFM_MT5",
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    instrument: null,
    policyId: "mif-hfm-market-structure",
    policyVersion: "1.1.0",
    engineId: "mif-market-structure",
    engineVersion: "1.1.0",
    assessmentTimestamp: ASSESSMENT_TS,
    status: "WARNING",
    bias: "BULLISH",
    causalRuleId: MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
    confirmedSwingCount: 1,
    provisionalSwingCount: 0,
    swings: [
      {
        swingId: "swing-high-1699990000-10",
        kind: "HIGH",
        status: "CONFIRMED",
        price: 2400,
        openTimeSec: 1_699_990_000,
        candleIndex: 10,
        confirmedAtIndex: 12,
        confirmedAtOpenTimeSec: CONFIRM_SEC,
        classification: "HH",
        priorSwingId: "swing-high-prior",
      },
    ],
    events: [
      {
        eventId: "evt-BOS:BULLISH:1699990000:1700000000",
        eventKey: "BOS:BULLISH:1699990000:1700000000",
        type: "BOS",
        direction: "BULLISH",
        status: "CONFIRMED",
        priceLevel: 2400,
        priorLevelSwingId: "swing-high-1699990000-10",
        breakOpenTimeSec: BREAK_SEC,
        breakCandleIndex: 20,
        trendStateAtEvent: "BULLISH",
        levelSwingPivotIndex: 10,
        levelSwingConfirmedAtIndex: 12,
        causalRuleId: MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
      },
    ],
    primaryRef: {
      refId: "swing-high-1699990000-10",
      refType: "SWING_HIGH",
      refSide: "BUY_SIDE",
      price: 2400,
      confirmed: true,
      openTimeSec: 1_699_990_000,
    },
    qualityRef: {
      sourceKind: "step1-data-integrity",
      status: "WARNING",
      inputIdentity: "q",
      assessmentId: "qi",
    },
    diagnosticsSummary: "test",
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalStructureInformationOnly: true,
    ...overrides,
  };
}

describe("MS-004 unixSecondsToIsoUtc", () => {
  it("converts Unix seconds to ISO-8601 UTC explicitly", () => {
    expect(unixSecondsToIsoUtc(BREAK_SEC)).toBe(new Date(BREAK_SEC * 1000).toISOString());
    expect(unixSecondsToIsoUtc(0)).toBe(new Date(0).toISOString());
  });

  it("returns null for invalid inputs without fabricating", () => {
    expect(unixSecondsToIsoUtc(null)).toBeNull();
    expect(unixSecondsToIsoUtc(undefined)).toBeNull();
    expect(unixSecondsToIsoUtc(Number.NaN)).toBeNull();
    expect(unixSecondsToIsoUtc(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("MS-004 STRUCTURE_EVENT timestamp lineage", () => {
  it("sets eventTime from breakOpenTimeSec and keeps observedAt as assessmentTimestamp", () => {
    const items = adaptMarketStructureToEvidence(baseAssessment(), {
      includeStructureEvents: true,
    });
    const evt = items.find((i) => i.evidenceType === "STRUCTURE_EVENT");
    expect(evt).toBeTruthy();
    const expectedOccurrence = new Date(BREAK_SEC * 1000).toISOString();
    expect(evt!.eventTime).toBe(expectedOccurrence);
    expect(evt!.observedAt).toBe(ASSESSMENT_TS);
    expect(evt!.eventTime).not.toBe(evt!.observedAt);
    expect(evt!.placesOrders).toBe(false);
    expect(evt!.acceptsForExecution).toBe(false);
  });

  it("exposes confirmationTime measurement from level swing confirmedAtOpenTimeSec", () => {
    const items = adaptMarketStructureToEvidence(baseAssessment(), {
      includeStructureEvents: true,
    });
    const evt = items.find((i) => i.evidenceType === "STRUCTURE_EVENT")!;
    const conf = evt.measurements.find((m) => m.id === "confirmationTime");
    expect(conf?.value).toBe(new Date(CONFIRM_SEC * 1000).toISOString());
    expect(conf?.unit).toBe("iso8601_utc");
    expect(conf?.value).not.toBe(evt.eventTime);
    expect(conf?.value).not.toBe(evt.observedAt);
  });

  it("does not fabricate occurrence or confirmation times when sources are missing/invalid", () => {
    const ms = baseAssessment({
      swings: [
        {
          swingId: "swing-high-x",
          kind: "HIGH",
          status: "CONFIRMED",
          price: 1,
          openTimeSec: 1,
          candleIndex: 1,
          confirmedAtIndex: 3,
          confirmedAtOpenTimeSec: null,
          classification: null,
          priorSwingId: null,
        },
      ],
      events: [
        {
          eventId: "evt-bad",
          eventKey: "BOS:BULLISH:1:NaN",
          type: "BOS",
          direction: "BULLISH",
          status: "CONFIRMED",
          priceLevel: 1,
          priorLevelSwingId: "swing-high-x",
          breakOpenTimeSec: Number.NaN,
          breakCandleIndex: 5,
          trendStateAtEvent: "BULLISH",
          levelSwingPivotIndex: 1,
          levelSwingConfirmedAtIndex: 3,
          causalRuleId: MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
        },
      ],
    });
    const evt = adaptMarketStructureToEvidence(ms, { includeStructureEvents: true }).find(
      (i) => i.evidenceType === "STRUCTURE_EVENT",
    )!;
    expect(evt.eventTime).toBeNull();
    expect(evt.observedAt).toBe(ASSESSMENT_TS);
    expect(evt.measurements.find((m) => m.id === "confirmationTime")).toBeUndefined();
    expect(evt.warnings.some((w) => /occurrence time unavailable/i.test(w))).toBe(true);
  });

  it("preserves event identity, provenance, and causal metadata", () => {
    const ms = baseAssessment();
    const evt = adaptMarketStructureToEvidence(ms, { includeStructureEvents: true }).find(
      (i) => i.evidenceType === "STRUCTURE_EVENT",
    )!;
    expect(evt.provenance.sourceAssessmentId).toBe("ms:test-ms004");
    expect(evt.provenance.sourceContractVersion).toBe(MIF_MARKET_STRUCTURE_CONTRACT_VERSION);
    expect(evt.levels[0]?.note).toBe("BOS:BULLISH:1699990000:1700000000");
    expect(evt.measurements.find((m) => m.id === "breakCandleIndex")?.value).toBe(20);
    expect(evt.measurements.find((m) => m.id === "breakOpenTimeSec")?.value).toBe(BREAK_SEC);
    expect(evt.measurements.find((m) => m.id === "causalRuleId")?.value).toBe(
      MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
    );
    expect(evt.measurements.find((m) => m.id === "trendStateAtEvent")?.value).toBe("BULLISH");
  });

  it("keeps chronological eventTime order across multiple events", () => {
    const earlier = BREAK_SEC - 3600;
    const later = BREAK_SEC;
    const ms = baseAssessment({
      events: [
        {
          eventId: "evt-later",
          eventKey: "BOS:BULLISH:1:1700000000",
          type: "BOS",
          direction: "BULLISH",
          status: "CONFIRMED",
          priceLevel: 2400,
          priorLevelSwingId: "swing-high-1699990000-10",
          breakOpenTimeSec: later,
          breakCandleIndex: 21,
          trendStateAtEvent: "BULLISH",
          levelSwingPivotIndex: 10,
          levelSwingConfirmedAtIndex: 12,
          causalRuleId: MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
        },
        {
          eventId: "evt-earlier",
          eventKey: "CHOCH:BEARISH:1:1699996400",
          type: "CHOCH",
          direction: "BEARISH",
          status: "CONFIRMED",
          priceLevel: 2300,
          priorLevelSwingId: "swing-high-1699990000-10",
          breakOpenTimeSec: earlier,
          breakCandleIndex: 18,
          trendStateAtEvent: "BULLISH",
          levelSwingPivotIndex: 10,
          levelSwingConfirmedAtIndex: 12,
          causalRuleId: MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
        },
      ],
    });
    const events = adaptMarketStructureToEvidence(ms, { includeStructureEvents: true }).filter(
      (i) => i.evidenceType === "STRUCTURE_EVENT",
    );
    expect(events).toHaveLength(2);
    const times = events.map((e) => e.eventTime!);
    expect(times[0]! < times[1]! || times[0]! > times[1]!).toBe(true);
    const sorted = [...times].sort();
    expect(sorted[0]).toBe(new Date(earlier * 1000).toISOString());
    expect(sorted[1]).toBe(new Date(later * 1000).toISOString());
  });

  it("leaves aggregate MARKET_STRUCTURE observedAt/eventTime as assessment snapshot", () => {
    const items = adaptMarketStructureToEvidence(baseAssessment(), {
      includeStructureEvents: true,
    });
    const agg = items.find((i) => i.evidenceType === "MARKET_STRUCTURE")!;
    expect(agg.eventTime).toBe(ASSESSMENT_TS);
    expect(agg.observedAt).toBe(ASSESSMENT_TS);
  });
});

describe("MS-004 OD path — STRUCTURE_EVENT timestamp measurements", () => {
  it("exposes eventTime and confirmationTime on dedicated MARKET_STRUCTURE OD refs", async () => {
    const { buildProductionEvidenceRefs } = await import(
      "../../../../ai/market-data/mt5-hfm/mif/production-integration/build-evidence.js"
    );
    const { baseCanonicalCandle } = await import(
      "../../../../ai/market-data/mt5-hfm/mif/index"
    );
    const ms = baseAssessment();
    expect(ms.primaryRef).toBeTruthy();
    expect(ms.events.length).toBeGreaterThan(0);
    const candles = Array.from({ length: 20 }, (_, i) =>
      baseCanonicalCandle({
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        openTimeSec: BREAK_SEC - (20 - i) * 3600,
        closeTimeSec: BREAK_SEC - (19 - i) * 3600,
        open: 1900,
        high: 1905,
        low: 1895,
        close: 1902,
        tickVolume: 1,
        realVolume: null,
        collapsedVolume: null,
        volumeType: "tick",
        spread: null,
        candleState: "CLOSED",
        priceBasis: "bid",
        timebase: "BROKER_SERVER",
        timezoneOffsetSec: null,
        brokerTimestampSec: BREAK_SEC - (20 - i) * 3600,
        receivedAt: null,
        availableAt: null,
        availabilityStatus: "KNOWN",
        sourceDialect: "hfm.historical-bar",
        sourceProvenance: "test",
        sourceMode: "HISTORICAL",
        sourceDataQuality: "ok",
        validation: { status: "ok", errors: [], warnings: [] },
        instrument: null,
      }),
    );
    const refs = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: ASSESSMENT_TS,
      dataQualityStatus: "VALID",
      integrity: null,
      regime: null,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      marketStructure: ms,
      primaryCandles: candles,
    });
    const struct = refs.filter((r) => r.family === "MARKET_STRUCTURE" && r.presence === "PRESENT");
    expect(struct.length).toBeGreaterThan(0);
    const m = new Map<string, unknown>();
    for (const r of struct) {
      for (const x of r.measurements ?? []) m.set(x.id, x.value);
    }
    expect(m.get("observedAt")).toBe(ASSESSMENT_TS);
    const ev = ms.events[0]!;
    const expectedEventTime = unixSecondsToIsoUtc(ev.breakOpenTimeSec);
    expect(m.get(`eventTime_${ev.eventKey}`)).toBe(expectedEventTime);
    expect(m.get(`confirmationTime_${ev.eventKey}`)).toBe(
      unixSecondsToIsoUtc(CONFIRM_SEC),
    );
    expect(m.get(`eventTime_${ev.eventKey}`)).not.toBe(ASSESSMENT_TS);
  });
});
