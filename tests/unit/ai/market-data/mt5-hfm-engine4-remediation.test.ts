/**
 * Engine 4E post-activation remediation: HTTP gate, forming claims, OpenAI AND-gate,
 * enforcementActive reporting, and Charts panel refusal rendering.
 */
import { describe, expect, it } from "vitest";
import { E4_POLICY_ENFORCEMENT_ENV_KEY } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/flag.js";
import {
  evaluateMifHttpAnalyticalGate,
  evaluateStoredMifClaimGate,
  mifAnalyticalRefusalBody,
} from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-gate.js";
import { requireE4Capability } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/require-capability.js";
import { evaluateOpenAiReasoningGate } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/e4-openai-gate.js";
import { HFM_REASONING_REQUIRED_TFS } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/constants.js";
import { inferCandleFormationFromTipStates } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/quality-from-snapshot.js";
import type { HfmAnalysisContextResult } from "../../../../ai/market-data/mt5-hfm/analysis/types.js";
import { analyticalPanelFromResponse } from "../../../../desktop/forex/hfm-dashboard/charts/analysis/panel-policy.js";

const ON = { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "1" };
const OFF = { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "0" };
const ERR = { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "maybe" };
/** After H1 close of open=1_700_003_600 so confirmed_closed eligibility can succeed. */
const NOW_AFTER_CLOSED_H1_MS = (1_700_003_600 + 3600 + 60) * 1000;

function closedBar(time: number) {
  // P09-F022 — Engine 4 confirmed_closed requires comparable UTC provenance (never OHLC-only).
  return {
    time,
    open: 1.1,
    high: 1.2,
    low: 1.0,
    close: 1.15,
    closed: true as const,
    openTimeUtc: time,
    brokerOpenTime: time,
    brokerUtcOffsetSec: 0,
    timestampNormalizationStatus: "NORMALIZED" as const,
    availableAtUtcSec: time + 60,
  };
}

describe("enforcementActive reporting", () => {
  it("reports active on a refusal while the flag is enabled", () => {
    const out = requireE4Capability({
      quality: null,
      consumer: "mif_orchestration",
      capability: "mif_normal",
      env: ON,
    });
    expect(out.allowed).toBe(false);
    expect(out.enforcementMode).toBe("ENFORCEMENT_ENABLED");
    expect(out.enforcementActive).toBe(true);
    expect(out.wire.enforcementActive).toBe(true);
    expect(out.wire.enforcementMode).toBe("ENFORCEMENT_ENABLED");
  });

  it("reports inactive when enforcement is disabled", () => {
    const out = requireE4Capability({
      quality: null,
      consumer: "mif_orchestration",
      capability: "mif_normal",
      env: OFF,
    });
    expect(out.allowed).toBe(true);
    expect(out.enforcementMode).toBe("ENFORCEMENT_DISABLED");
    expect(out.enforcementActive).toBe(false);
  });

  it("reports inactive and refuses work when the flag is unreadable", () => {
    const out = requireE4Capability({
      quality: null,
      consumer: "mif_orchestration",
      capability: "mif_normal",
      env: ERR,
    });
    expect(out.allowed).toBe(false);
    expect(out.enforcementMode).toBe("ENFORCEMENT_ERROR");
    expect(out.enforcementActive).toBe(false);
  });
});

describe("forming candle claims", () => {
  it("allows live analytical caps on a forming tip but refuses closed-confirmation claims", () => {
    const q = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["M15"],
      series: [{
        timeframe: "M15",
        bars: [closedBar(1_700_000_000)],
      }],
      evidenceKind: "historical",
      env: ON,
    }).quality;
    expect(q).toBeTruthy();
    for (const capability of ["new_orchestration", "mif_normal", "openai_analysis"] as const) {
      const out = requireE4Capability({
        quality: q,
        consumer:
          capability === "openai_analysis"
            ? "openai"
            : capability === "new_orchestration"
              ? "charts_intelligence"
              : "mif_orchestration",
        capability,
        expectedSymbol: "EURUSD",
        expectedSourceId: q!.sourceId,
        candleFormation: "forming",
        phase2Approval: capability === "openai_analysis"
          ? { approvedForAiReasoning: true, phase2Status: "VALID" }
          : null,
        env: ON,
      });
      expect(out.allowed).toBe(true);
      expect(out.reasonCodes).toContain("E4_FORMING_CANDLE_OBSERVED");
      expect(out.reasonCodes).not.toContain("E4_FORMING_CANDLE_NOT_CLOSED_CONFIRMATION");
      expect(out.enforcementActive).toBe(true);
    }
    const confirmed = requireE4Capability({
      quality: q!,
      consumer: "charts_intelligence",
      capability: "new_confirmed_analysis",
      expectedSymbol: "EURUSD",
      expectedSourceId: q!.sourceId,
      candleFormation: "forming",
      env: ON,
    });
    expect(confirmed.allowed).toBe(false);
    expect(confirmed.reasonCodes).toContain("E4_FORMING_CANDLE_NOT_CLOSED_CONFIRMATION");
  });

  it("still allows market-watch display on a forming candle", () => {
    const q = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["M15"],
      series: [{ timeframe: "M15", bars: [closedBar(1_700_000_000)] }],
      evidenceKind: "historical",
      env: ON,
    }).quality!;
    const out = requireE4Capability({
      quality: q,
      consumer: "market_watch",
      capability: "market_watch_display",
      expectedSymbol: "EURUSD",
      expectedSourceId: q.sourceId,
      candleFormation: "forming",
      env: ON,
    });
    expect(out.allowed).toBe(true);
    expect(out.decision).toBe("NORMAL");
    expect(out.wire.permittedCapabilities).toEqual(["market_watch_display"]);
  });
});

describe("MIF HTTP analytical gate", () => {
  const nowMs = NOW_AFTER_CLOSED_H1_MS;

  it("allows mif_normal for valid closed historical bars", () => {
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{
        timeframe: "H1",
        bars: [closedBar(1_700_000_000), closedBar(1_700_003_600)],
      }],
      evidenceKind: "historical",
      nowMs,
      env: ON,
    });
    expect(gate.outcome.allowed).toBe(true);
    expect(gate.outcome.decision).toBe("NORMAL");
    expect(gate.quality?.qualityStatus).toBe("VALID");
    expect(gate.candleFormation).toBe("closed");
    expect(gate.outcome.placesOrders).toBe(false);
  });

  it("blocks invalid OHLC and does not call it VALID", () => {
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{
        timeframe: "H1",
        bars: [{ time: 1_700_000_000, open: 1, high: 0.5, low: 2, close: 1, closed: true }],
      }],
      evidenceKind: "historical",
      nowMs,
      env: ON,
    });
    expect(gate.outcome.allowed).toBe(false);
    expect(gate.quality?.qualityStatus).toBe("INVALID");
    expect(gate.outcome.decision).toBe("BLOCKED");
  });

  it("fails closed when the series is missing", () => {
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [],
      evidenceKind: "live",
      nowMs,
      env: ON,
    });
    expect(gate.outcome.allowed).toBe(false);
    expect(gate.outcome.reasonCodes.join(" ")).toMatch(/MISSING|UNAVAILABLE|E4_QUALITY/);
    expect(gate.quality?.qualityStatus).not.toBe("VALID");
  });

  it("denies new work on stale evidence", () => {
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{
        timeframe: "H1",
        bars: [closedBar(1_700_000_000)],
        freshness: "STALE",
      }],
      evidenceKind: "historical",
      nowMs,
      env: ON,
    });
    expect(gate.quality?.qualityStatus).toBe("STALE");
    expect(gate.outcome.decision).toBe("DISPLAY_ONLY");
    expect(gate.outcome.allowed).toBe(false);
  });

  it("denies degraded evidence instead of running a full analysis", () => {
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{
        timeframe: "H1",
        bars: [closedBar(1_700_000_000)],
        freshness: "DEGRADED",
      }],
      evidenceKind: "historical",
      nowMs,
      env: ON,
    });
    expect(gate.outcome.decision).toBe("RESTRICTED");
    expect(gate.outcome.allowed).toBe(false);
  });

  it("drops a live forming tip and analyzes the closed bars", () => {
    const open = 1_700_000_000;
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["M15"],
      series: [{
        timeframe: "M15",
        bars: [
          closedBar(open),
          {
            time: open + 900,
            open: 1.1,
            high: 1.2,
            low: 1.0,
            close: 1.16,
            openTimeUtc: open + 900,
            brokerOpenTime: open + 900,
            brokerUtcOffsetSec: 0,
            timestampNormalizationStatus: "NORMALIZED" as const,
          },
        ],
      }],
      evidenceKind: "live",
      nowMs: (open + 900 + 60) * 1000,
      env: ON,
    });
    expect(gate.formingTipExcluded).toBe(true);
    expect(gate.closedSeries[0]?.bars).toHaveLength(1);
    expect(gate.outcome.allowed).toBe(true);
    expect(gate.candleFormation).toBe("closed");
  });

  it("fails closed when the only live bar is still forming", () => {
    const open = 1_700_000_000;
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["M15"],
      series: [{
        timeframe: "M15",
        bars: [{
          time: open,
          open: 1.1,
          high: 1.2,
          low: 1.0,
          close: 1.16,
          openTimeUtc: open,
          brokerOpenTime: open,
          brokerUtcOffsetSec: 0,
          timestampNormalizationStatus: "NORMALIZED" as const,
        }],
      }],
      evidenceKind: "live",
      nowMs: (open + 60) * 1000,
      env: ON,
    });
    expect(gate.outcome.allowed).toBe(false);
    expect(gate.outcome.enforcementActive).toBe(true);
  });

  it("fails closed on an identity mismatch", () => {
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: [closedBar(1_700_000_000)] }],
      evidenceKind: "historical",
      expectedSnapshotHash: "0".repeat(64),
      nowMs: NOW_AFTER_CLOSED_H1_MS,
      env: ON,
    });
    expect(gate.outcome.allowed).toBe(false);
    expect(gate.outcome.reasonCodes).toContain("E4_QUALITY_IDENTITY_MISMATCH");
  });

  it("keeps the more restrictive MIF-native decision", () => {
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: [closedBar(1_700_000_000)] }],
      evidenceKind: "historical",
      mifNativeStatus: "BLOCKED",
      nowMs: NOW_AFTER_CLOSED_H1_MS,
      env: ON,
    });
    expect(gate.outcome.decision).toBe("BLOCKED");
    expect(gate.outcome.allowed).toBe(false);
    expect(gate.outcome.mifConflictApplied).toBe(true);
  });

  it("fails closed for a stored claim with missing quality or unknown formation", () => {
    const missing = evaluateStoredMifClaimGate({
      symbol: "EURUSD",
      dataQualityStatus: null,
      capability: "mif_normal",
      env: ON,
    });
    expect(missing.outcome.allowed).toBe(false);
    expect(missing.outcome.enforcementActive).toBe(true);
    expect(missing.quality?.qualityStatus ?? null).not.toBe("VALID");

    const unknown = evaluateStoredMifClaimGate({
      symbol: "EURUSD",
      dataQualityStatus: "VALID",
      candleFormation: "unknown",
      capability: "mif_normal",
      env: ON,
    });
    expect(unknown.outcome.allowed).toBe(false);
    expect(unknown.outcome.reasonCodes).toContain("E4_CANDLE_FORMATION_UNKNOWN");
  });

  it("returns a refusal body that records no computation and no persistence", () => {
    const gate = evaluateStoredMifClaimGate({
      symbol: "EURUSD",
      dataQualityStatus: null,
      env: ON,
    });
    const body = mifAnalyticalRefusalBody(gate);
    expect(body.ok).toBe(false);
    expect((body.error as { code: string }).code).toBe("E4_POLICY_DENIED");
    expect(body.analyticalComputation).toBe("skipped");
    expect(body.persisted).toBe(false);
    expect(body.placesOrders).toBe(false);
    expect(body.acceptsForExecution).toBe(false);
    expect(body.analyticalConfidenceIsNotWinProbability).toBe(true);
    expect((body.e4Policy as { enforcementActive: boolean }).enforcementActive).toBe(true);
  });
});

describe("candle formation tip inference", () => {
  it("falls back to pack CLOSED when chart TF tip is missing from tipStates", () => {
    expect(
      inferCandleFormationFromTipStates(
        { H1: "CLOSED", M30: "CLOSED", M15: "CLOSED", M5: "CLOSED" },
        "M1",
      ),
    ).toBe("closed");
  });

  it("keeps primary FORMING when present", () => {
    expect(
      inferCandleFormationFromTipStates(
        { M1: "FORMING", H1: "CLOSED" },
        "M1",
      ),
    ).toBe("forming");
  });

  it("returns unknown only when all tips are missing", () => {
    expect(
      inferCandleFormationFromTipStates(
        { H1: "MISSING", M30: "MISSING" },
        "H1",
      ),
    ).toBe("unknown");
  });
});

describe("OpenAI AND gate", () => {
  function context(over: {
    status?: string;
    approved?: boolean;
    forming?: boolean;
    timeframes?: boolean;
    chartTf?: string;
  }): HfmAnalysisContextResult {
    const tfs = Object.fromEntries(HFM_REASONING_REQUIRED_TFS.map((tf) => [tf, {
      symbol: "EURUSD",
      timeframe: tf,
      historical: over.timeframes === false ? [] : [{
        symbol: "EURUSD",
        timeframe: tf,
        timestamp: 1_700_000_000,
        open: 1,
        high: 2,
        low: 0.5,
        close: 1.5,
        isCurrent: false,
      }],
      current: over.forming ? { isCurrent: true } : null,
      candleCount: over.timeframes === false ? 0 : 1,
      freshness: "fresh",
      validationStatus: "ok",
    }]));
    return {
      ok: true,
      state: "COMPLETED",
      job: { symbolAtStart: "EURUSD" } as HfmAnalysisContextResult["job"],
      snapshot: {
        snapshotId: "snap-1",
        snapshotHash: "a".repeat(64),
        hashVersion: "v1",
        provider: "HFM_MT5",
        symbol: "EURUSD",
        capturedAt: new Date().toISOString(),
        chartTimeframeAtStart: over.chartTf ?? "H1",
        timeframes: tfs as never,
        quote: { quoteVersionId: "qv-1" } as never,
        dataQuality: {
          status: over.status ?? "VALID",
          approvedForAiReasoning: over.approved ?? true,
          errors: [],
          warnings: [],
          policyNote: "fixture",
        } as never,
        synchronization: { status: "VALID" } as never,
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      },
      chartImages: {},
      timings: { collectMs: 0, normalizeMs: 0, validateMs: 0, syncMs: 0, renderMs: 0, totalMs: 0 },
      diagnostics: [],
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    };
  }

  it("allows reasoning only when Phase 2 and Engine 4E both allow it", () => {
    const both = evaluateOpenAiReasoningGate(context({}), ON);
    expect(both.phase2Approved).toBe(true);
    expect(both.allowed).toBe(true);
    expect(both.outcome.enforcementActive).toBe(true);
  });

  it("denies when Phase 2 denies even if Engine 4E would allow", () => {
    const denied = evaluateOpenAiReasoningGate(context({ status: "INVALID", approved: false }), OFF);
    expect(denied.phase2Approved).toBe(false);
    expect(denied.allowed).toBe(false);
  });

  it("allows OpenAI when Phase 2 approves and a forming tip is only observational", () => {
    const forming = evaluateOpenAiReasoningGate(context({ forming: true }), ON);
    expect(forming.phase2Approved).toBe(true);
    expect(forming.allowed).toBe(true);
    expect(forming.outcome.reasonCodes).toContain("E4_FORMING_CANDLE_OBSERVED");
    expect(forming.outcome.reasonCodes).not.toContain("E4_FORMING_CANDLE_NOT_CLOSED_CONFIRMATION");
  });

  it("does not force unknown when chart TF is outside the reasoning pack but pack tips are CLOSED", () => {
    const gate = evaluateOpenAiReasoningGate(context({ chartTf: "M1" }), ON);
    expect(gate.phase2Approved).toBe(true);
    expect(gate.allowed).toBe(true);
    expect(gate.outcome.reasonCodes).not.toContain("E4_CANDLE_FORMATION_UNKNOWN");
  });

  it("denies OpenAI when Phase 2 allows and Engine 4E quality is unavailable", () => {
    const denied = evaluateOpenAiReasoningGate(context({ timeframes: false }), ON);
    expect(denied.phase2Approved).toBe(true);
    expect(denied.allowed).toBe(false);
    expect(denied.outcome.reasonCodes.join(" ")).toMatch(/INCOMPLETE|UNAVAILABLE|MISSING|E4_/);
  });

  it("denies when both deny", () => {
    const both = evaluateOpenAiReasoningGate(context({ status: "INVALID", approved: false, forming: true }), ON);
    expect(both.allowed).toBe(false);
    expect(both.phase2Approved).toBe(false);
  });

  it("denies missing quality and a failed quality build", () => {
    const missing = evaluateOpenAiReasoningGate({
      ...context({}),
      snapshot: null,
    }, ON);
    expect(missing.allowed).toBe(false);
    expect(missing.outcome.reasonCodes).toContain("E4_QUALITY_MISSING");

    const failed = evaluateOpenAiReasoningGate(context({ timeframes: false }), ON);
    expect(failed.phase2Approved).toBe(true);
    expect(failed.allowed).toBe(false);
  });

  it("denies stale evidence", () => {
    const stale = evaluateOpenAiReasoningGate(context({ status: "STALE", approved: false }), ON);
    expect(stale.allowed).toBe(false);
  });
});

describe("Charts panel refusal", () => {
  it("hides a previous result when the response is a policy refusal", () => {
    const view = analyticalPanelFromResponse({
      ok: false,
      error: { message: "forming candle cannot authorize closed-candle claims" },
      e4Policy: {
        decision: "RESTRICTED",
        userExplanation: "forming candle cannot authorize closed-candle claims",
        enforcementActive: true,
      },
    });
    expect(view.showAssessment).toBe(false);
    expect(view.decision).toBe("RESTRICTED");
    expect(view.enforcementActive).toBe(true);
    expect(view.message).toMatch(/forming candle/);
  });

  it("shows an assessment only when the response succeeded", () => {
    const view = analyticalPanelFromResponse({
      ok: true,
      e4Policy: { decision: "NORMAL", userExplanation: "MIF NORMAL", enforcementActive: true },
    });
    expect(view.showAssessment).toBe(true);
    expect(view.decision).toBe("NORMAL");
  });
});
