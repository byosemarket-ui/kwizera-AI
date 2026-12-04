/**
 * Step 10 MS-005 — Market Structure evidence presence & classification.
 */
import { describe, expect, it } from "vitest";
import { buildProductionEvidenceRefs } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/build-evidence.js";
import type { MifCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/canonical/candle.js";
import type { MifMarketStructureAssessment } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/types.js";
import type { MifMarketRegimeAssessment } from "../../../../ai/market-data/mt5-hfm/mif/analysis/regime/types.js";
import type { MifDetectionEvidenceRef } from "../../../../ai/market-data/mt5-hfm/mif/opportunity-detection/types.js";
import {
  isDedicatedMarketStructureEvidence,
  isPresentUsable,
  resolveMarketStructureEvidenceClass,
} from "../../../../ai/market-data/mt5-hfm/mif/opportunity-detection/detectors/shared.js";
import {
  MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
  MIF_MARKET_STRUCTURE_CONTRACT_ID,
  MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
  MIF_MARKET_STRUCTURE_ENGINE_ID,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/contracts.js";

function candle(
  partial: Partial<MifCanonicalCandle> & { openTimeSec: number; candleState: MifCanonicalCandle["candleState"] },
): MifCanonicalCandle {
  return {
    providerId: "HFM_MT5",
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    openTimeSec: partial.openTimeSec,
    open: 2000,
    high: 2001,
    low: 1999,
    close: 2000.5,
    tickVolume: 10,
    realVolume: null,
    spread: 2,
    timebase: "BROKER_SERVER",
    candleState: partial.candleState,
    source: "test",
    ...partial,
  } as MifCanonicalCandle;
}

const primaryCandles = [
  candle({ openTimeSec: 100, candleState: "CLOSED" }),
  candle({ openTimeSec: 200, candleState: "CLOSED" }),
  candle({ openTimeSec: 300, candleState: "FORMING" }),
];

function baseMs(
  overrides: Partial<MifMarketStructureAssessment> = {},
): MifMarketStructureAssessment {
  return {
    contractId: MIF_MARKET_STRUCTURE_CONTRACT_ID,
    contractVersion: MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
    scope: "phase5d6-market-structure",
    assessmentId: "ms:test-1",
    inputIdentity: "ms-in-1",
    providerId: "HFM_MT5",
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    instrument: null,
    policyId: "mif-hfm-market-structure",
    policyVersion: "1.1.0",
    engineId: MIF_MARKET_STRUCTURE_ENGINE_ID,
    engineVersion: "1.1.0",
    assessmentTimestamp: "2026-12-04T15:00:00.000Z",
    status: "VALID",
    bias: "BULLISH",
    causalRuleId: MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
    confirmedSwingCount: 1,
    provisionalSwingCount: 0,
    swings: [],
    events: [],
    primaryRef: null,
    qualityRef: {
      sourceKind: "step1-data-integrity",
      status: "VALID",
      inputIdentity: "q-in",
      assessmentId: "q-1",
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

function baseRegime(
  overrides: Partial<MifMarketRegimeAssessment> = {},
): MifMarketRegimeAssessment {
  return {
    contractId: "kwizera.mif.market-regime.v1",
    contractVersion: "1.0.0",
    assessmentId: "reg:test-1",
    inputIdentity: "reg-in-1",
    providerId: "HFM_MT5",
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    engineId: "mif-market-regime",
    engineVersion: "1.0.0",
    policyVersion: "1.0.0",
    assessmentTimestamp: "2026-12-04T15:00:00.000Z",
    status: "VALID",
    direction: "BULLISH",
    structure: "TRENDING",
    volatility: "NORMAL",
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    ...overrides,
  } as MifMarketRegimeAssessment;
}

function build(input: {
  marketStructure?: MifMarketStructureAssessment | null;
  regime?: MifMarketRegimeAssessment | null;
  dataQualityStatus?: "VALID" | "WARNING" | "DEGRADED" | "BLOCKED" | "MISSING";
}) {
  return buildProductionEvidenceRefs({
    primaryTimeframe: "H1",
    assessmentTimestamp: "2026-12-04T15:00:00.000Z",
    dataQualityStatus: input.dataQualityStatus ?? "VALID",
    integrity: null,
    regime: input.regime ?? null,
    fibonacci: null,
    chartPatterns: null,
    harmonic: null,
    mtf: null,
    marketStructure: input.marketStructure ?? null,
    primaryCandles,
  });
}

function structureRefs(refs: MifDetectionEvidenceRef[]) {
  return refs.filter((r) => r.family === "MARKET_STRUCTURE");
}

describe("MS-005 Market Structure evidence classification", () => {
  it("1. valid direct primary → PRESENT, DIRECT_PRIMARY with MS provenance", () => {
    const refs = build({
      marketStructure: baseMs({
        status: "VALID",
        primaryRef: {
          refId: "swing-high-1",
          refType: "SWING_HIGH",
          refSide: "BUY_SIDE",
          price: 2650,
          confirmed: true,
          openTimeSec: 100,
        },
      }),
    });
    const s = structureRefs(refs);
    expect(s.length).toBeGreaterThan(0);
    expect(s.every((r) => r.presence === "PRESENT")).toBe(true);
    expect(s.every((r) => r.evidenceClass === "DIRECT_PRIMARY")).toBe(true);
    expect(s.every((r) => r.sourceEngine === MIF_MARKET_STRUCTURE_ENGINE_ID)).toBe(true);
    expect(s.every((r) => r.sourceContractId === MIF_MARKET_STRUCTURE_CONTRACT_ID)).toBe(true);
    expect(s.every((r) => isDedicatedMarketStructureEvidence(r))).toBe(true);
    expect(s.every((r) => !/REGIME_PROJECTION|PARTIAL projection/i.test(r.notes ?? ""))).toBe(true);
  });

  it("2. valid direct events without primaryRef → PRESENT, DIRECT_EVENTS_ONLY", () => {
    const refs = build({
      marketStructure: baseMs({
        status: "WARNING",
        primaryRef: null,
        confirmedSwingCount: 0,
        events: [
          {
            eventId: "ev1",
            eventKey: "CHOCH:1",
            type: "CHOCH",
            direction: "BEARISH",
            status: "CONFIRMED",
            priceLevel: 2640,
            priorLevelSwingId: "sw1",
            breakOpenTimeSec: 200,
            breakCandleIndex: 2,
            trendStateAtEvent: "BULLISH",
            levelSwingPivotIndex: 1,
            levelSwingConfirmedAtIndex: 2,
            causalRuleId: MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
          },
        ],
      }),
    });
    const s = structureRefs(refs);
    expect(s.length).toBeGreaterThan(0);
    expect(s.every((r) => r.presence === "PRESENT")).toBe(true);
    expect(s.every((r) => r.evidenceClass === "DIRECT_EVENTS_ONLY")).toBe(true);
    expect(s.every((r) => r.sourceEngine === MIF_MARKET_STRUCTURE_ENGINE_ID)).toBe(true);
    expect(s.every((r) => /primaryRef=ABSENT/.test(r.notes ?? ""))).toBe(true);
    expect(s.every((r) => isDedicatedMarketStructureEvidence(r))).toBe(true);
  });

  it("3. regime-only projection → REGIME_PROJECTION, never dedicated", () => {
    const refs = build({
      marketStructure: null,
      regime: baseRegime({ structure: "TRENDING" }),
    });
    const s = structureRefs(refs);
    expect(s.length).toBeGreaterThan(0);
    expect(s.every((r) => r.presence === "PRESENT")).toBe(true);
    expect(s.every((r) => r.evidenceClass === "REGIME_PROJECTION")).toBe(true);
    expect(s.every((r) => r.sourceEngine === "mif-market-regime")).toBe(true);
    expect(s.every((r) => r.sourceEngine !== MIF_MARKET_STRUCTURE_ENGINE_ID)).toBe(true);
    expect(s.every((r) => /PARTIAL projection/i.test(r.notes ?? ""))).toBe(true);
    expect(s.every((r) => /notDedicatedMarketStructure=TRUE/.test(r.notes ?? ""))).toBe(true);
    expect(s.every((r) => !isDedicatedMarketStructureEvidence(r))).toBe(true);
    // Backward-compatible: still PRESENT usable for PARTIAL consumers
    expect(s.every((r) => isPresentUsable(r))).toBe(true);
  });

  it("4. no direct evidence and no regime projection → ABSENT", () => {
    const refs = build({
      marketStructure: null,
      regime: null,
    });
    const s = structureRefs(refs);
    expect(s.length).toBeGreaterThan(0);
    expect(s.every((r) => r.presence === "ABSENT")).toBe(true);
    expect(s.every((r) => r.evidenceClass == null || r.evidenceClass === null)).toBe(true);
    expect(s.every((r) => !isDedicatedMarketStructureEvidence(r))).toBe(true);
  });

  it("5. DEGRADED direct MS cannot be promoted to dedicated PRESENT by regime fallback", () => {
    const refs = build({
      dataQualityStatus: "DEGRADED",
      marketStructure: baseMs({
        status: "DEGRADED",
        // Simulate MS-003 withhold: empty anchors even if a leak attempted
        primaryRef: {
          refId: "leaked",
          refType: "SWING_HIGH",
          refSide: "BUY_SIDE",
          price: 1,
          confirmed: true,
          openTimeSec: 1,
        },
        events: [
          {
            eventId: "ev-leak",
            eventKey: "BOS:leak",
            type: "BOS",
            direction: "BULLISH",
            status: "CONFIRMED",
            priceLevel: 1,
            priorLevelSwingId: null,
            breakOpenTimeSec: 1,
            breakCandleIndex: 0,
            trendStateAtEvent: "BULLISH",
            levelSwingPivotIndex: null,
            levelSwingConfirmedAtIndex: null,
            causalRuleId: MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
          },
        ],
      }),
      regime: baseRegime({ structure: "TRENDING", status: "VALID" }),
    });
    const s = structureRefs(refs);
    expect(s.length).toBeGreaterThan(0);
    // May be PRESENT as regime projection, never dedicated
    expect(s.every((r) => r.evidenceClass === "REGIME_PROJECTION")).toBe(true);
    expect(s.every((r) => r.sourceEngine === "mif-market-regime")).toBe(true);
    expect(s.every((r) => r.sourceEngine !== MIF_MARKET_STRUCTURE_ENGINE_ID)).toBe(true);
    expect(s.every((r) => /degradedMsNotPromoted=TRUE/.test(r.notes ?? ""))).toBe(true);
    expect(s.every((r) => !isDedicatedMarketStructureEvidence(r))).toBe(true);
  });

  it("6. BLOCKED and MISSING fail closed for dedicated evidence", () => {
    for (const status of ["BLOCKED", "MISSING"] as const) {
      const refs = build({
        marketStructure: baseMs({
          status: status === "MISSING" ? "INSUFFICIENT_DATA" : "BLOCKED",
          primaryRef: {
            refId: "x",
            refType: "SWING_LOW",
            refSide: "SELL_SIDE",
            price: 1,
            confirmed: true,
            openTimeSec: 1,
          },
        }),
        regime: null,
      });
      const s = structureRefs(refs);
      expect(s.every((r) => r.presence === "ABSENT")).toBe(true);
      expect(s.every((r) => !isDedicatedMarketStructureEvidence(r))).toBe(true);
      expect(s.every((r) => r.evidenceClass !== "DIRECT_PRIMARY")).toBe(true);
      expect(s.every((r) => r.evidenceClass !== "DIRECT_EVENTS_ONLY")).toBe(true);
    }
  });

  it("7. null and unknown quality states fail closed for dedicated evidence", () => {
    const refsNull = build({
      marketStructure: null,
      regime: null,
    });
    expect(structureRefs(refsNull).every((r) => r.presence === "ABSENT")).toBe(true);

    const refsUnknown = build({
      marketStructure: baseMs({
        status: "UNKNOWN" as never,
        primaryRef: {
          refId: "x",
          refType: "SWING_HIGH",
          refSide: "BUY_SIDE",
          price: 1,
          confirmed: true,
          openTimeSec: 1,
        },
      }),
      regime: null,
    });
    const s = structureRefs(refsUnknown);
    expect(s.every((r) => r.presence === "ABSENT")).toBe(true);
    expect(s.every((r) => !isDedicatedMarketStructureEvidence(r))).toBe(true);
  });

  it("8. source engine / provenance correct for every evidence class", () => {
    const primary = structureRefs(build({
      marketStructure: baseMs({
        primaryRef: {
          refId: "p",
          refType: "SWING_HIGH",
          refSide: "BUY_SIDE",
          price: 10,
          confirmed: true,
          openTimeSec: 1,
        },
      }),
    }))[0]!;
    expect(primary.sourceEngine).toBe(MIF_MARKET_STRUCTURE_ENGINE_ID);
    expect(primary.sourceContractVersion).toBe(MIF_MARKET_STRUCTURE_CONTRACT_VERSION);
    expect(primary.evidenceClass).toBe("DIRECT_PRIMARY");

    const eventsOnly = structureRefs(build({
      marketStructure: baseMs({
        primaryRef: null,
        events: [
          {
            eventId: "e",
            eventKey: "BOS:e",
            type: "BOS",
            direction: "BULLISH",
            status: "CANDIDATE",
            priceLevel: 2,
            priorLevelSwingId: null,
            breakOpenTimeSec: 2,
            breakCandleIndex: 1,
            trendStateAtEvent: "RANGE",
            levelSwingPivotIndex: null,
            levelSwingConfirmedAtIndex: null,
            causalRuleId: MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
          },
        ],
      }),
    }))[0]!;
    expect(eventsOnly.sourceEngine).toBe(MIF_MARKET_STRUCTURE_ENGINE_ID);
    expect(eventsOnly.evidenceClass).toBe("DIRECT_EVENTS_ONLY");

    const regime = structureRefs(build({
      regime: baseRegime({ assessmentId: "reg:abc" }),
    }))[0]!;
    expect(regime.sourceEngine).toBe("mif-market-regime");
    expect(regime.sourceAssessmentId).toBe("reg:abc");
    expect(regime.evidenceClass).toBe("REGIME_PROJECTION");
  });

  it("9. existing OD consumers remain compatible (PRESENT + PARTIAL notes + isPresentUsable)", () => {
    const refs = build({
      regime: baseRegime({ structure: "TRANSITION" }),
    });
    const s = structureRefs(refs)[0]!;
    expect(s.presence).toBe("PRESENT");
    expect(s.family).toBe("MARKET_STRUCTURE");
    expect(s.notes).toMatch(/PARTIAL projection/);
    expect(isPresentUsable(s)).toBe(true);
    // Additive field does not remove existing keys
    expect(s).toHaveProperty("evidenceId");
    expect(s).toHaveProperty("qualityStatus");
    expect(s).toHaveProperty("sourceEngine");
  });

  it("10. legacy PARTIAL notes still resolve as REGIME_PROJECTION", () => {
    const legacy: MifDetectionEvidenceRef = {
      evidenceId: "tc.structure",
      family: "MARKET_STRUCTURE",
      presence: "PRESENT",
      sourceEngine: "mif-market-regime",
      sourceContractId: null,
      sourceContractVersion: null,
      sourcePolicyVersion: null,
      sourceAssessmentId: null,
      sourceInputIdentity: null,
      timeframe: "H1",
      timeframeRole: "INTERMEDIATE_STRUCTURE",
      assessmentTimestamp: "2026-12-04T15:00:00.000Z",
      qualityStatus: "VALID",
      candleState: "CLOSED",
      notes: "PARTIAL projection from regime",
    };
    expect(resolveMarketStructureEvidenceClass(legacy)).toBe("REGIME_PROJECTION");
    expect(isDedicatedMarketStructureEvidence(legacy)).toBe(false);
  });

  it("WARNING dedicated primary remains DIRECT_PRIMARY (MS-003 aligned)", () => {
    const s = structureRefs(build({
      marketStructure: baseMs({
        status: "WARNING",
        primaryRef: {
          refId: "w",
          refType: "SWING_LOW",
          refSide: "SELL_SIDE",
          price: 9,
          confirmed: true,
          openTimeSec: 9,
        },
      }),
    }))[0]!;
    expect(s.evidenceClass).toBe("DIRECT_PRIMARY");
    expect(s.qualityStatus).toBe("WARNING");
    expect(isDedicatedMarketStructureEvidence(s)).toBe(true);
  });

  it("DEGRADED MS without regime stays absent (not dedicated)", () => {
    const s = structureRefs(build({
      marketStructure: baseMs({
        status: "DEGRADED",
        primaryRef: null,
        events: [],
      }),
      regime: null,
    }))[0]!;
    expect(s.presence).toBe("ABSENT");
    expect(isDedicatedMarketStructureEvidence(s)).toBe(false);
  });
});
