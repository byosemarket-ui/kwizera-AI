/**
 * Step 10 / MS-006 + MS-007 — Design V2 D6/D5 policy verification.
 * MS-006: equalized MIF vs Charts window parity (no forced Charts merge).
 * MS-007: occurrence-ledger retention (no supersession FSM).
 */
import { describe, expect, it } from "vitest";
import { detectMarketStructure } from "../../../../ai/forex-structure/detect.js";
import {
  detectStructureEventsCausal,
} from "../../../../ai/forex-structure/events-causal.js";
import { DEFAULT_STRUCTURE_PARAMS, mergeStructureParams } from "../../../../ai/forex-structure/params.js";
import { detectSwings } from "../../../../ai/forex-structure/swings.js";
import type { StructureCandle } from "../../../../ai/forex-structure/types.js";
import {
  MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/contracts.js";

const params = mergeStructureParams();

function hl(
  index: number,
  high: number,
  low: number,
  closed = true,
): StructureCandle {
  const mid = (high + low) / 2;
  return {
    time: 1_700_000_000 + index * 3600,
    open: mid,
    high,
    low,
    close: mid,
    volume: 1,
    isClosed: closed,
    closed,
  };
}

/** Long oscillating closed series with more history than scanBars. */
function longOscillatingSeries(n = 260): StructureCandle[] {
  const out: StructureCandle[] = [];
  for (let i = 0; i < n; i += 1) {
    const base = 2000 + Math.sin(i / 3) * 12 + (i % 7) * 0.4;
    out.push(hl(i, base + 4, base - 4, true));
  }
  return out;
}

describe("Step10 MS-006 — MIF vs Charts dual-window policy", () => {
  it("documents intentional retention limits (Design V2 D7)", () => {
    expect(DEFAULT_STRUCTURE_PARAMS.maxSwings).toBe(40);
    expect(DEFAULT_STRUCTURE_PARAMS.maxEvents).toBe(20);
    expect(DEFAULT_STRUCTURE_PARAMS.scanBars).toBe(200);
    expect(MIF_MARKET_STRUCTURE_CONTRACT_VERSION).toBe("1.2.0");
  });

  it("equalized closed window yields matching swing kinds/indexes vs Charts path", () => {
    const full = longOscillatingSeries(260);
    // Charts path: trailing scanBars closed window, no forming.
    const charts = detectMarketStructure({
      provider: "HFM_MT5",
      symbol: "XAUUSD",
      timeframe: "H1",
      candles: full,
      includeForming: false,
      params,
    });
    expect(charts.validation.ok).toBe(true);

    // Equalized MIF-style call: feed exactly the same trailing closed window.
    const closedScanStart = Math.max(0, full.length - params.scanBars);
    const equalizedWindow = full.slice(closedScanStart);
    const mifLikeSwings = detectSwings(
      equalizedWindow,
      equalizedWindow.length,
      params,
      false,
    );

    const chartsFp = charts.swings.map((s) => `${s.kind}:${s.index}:${s.status}`);
    const mifFp = mifLikeSwings.map((s) => `${s.kind}:${s.index}:${s.status}`);
    expect(mifFp).toEqual(chartsFp);
  });

  it("unequalized longer MIF series is allowed to differ from Charts scanBars window", () => {
    const full = longOscillatingSeries(260);
    const charts = detectMarketStructure({
      provider: "HFM_MT5",
      symbol: "XAUUSD",
      timeframe: "H1",
      candles: full,
      includeForming: false,
      params,
    });
    // MIF-style uncapped swings over the full series (canonical graph producer).
    const fullSwings = detectSwings(full, full.length, params, false, {
      skipMaxSwingsCap: true,
    });
    expect(fullSwings.length).toBeGreaterThanOrEqual(charts.swings.length);
    // Policy: inequality without equalization is expected — not a defect.
    const chartsIds = new Set(charts.swings.map((s) => `${s.kind}:${s.time}`));
    const fullIds = new Set(fullSwings.map((s) => `${s.kind}:${s.time}`));
    // Full series contains Charts window swings (subset relation on pivot times).
    for (const id of chartsIds) {
      expect(fullIds.has(id)).toBe(true);
    }
  });
});

describe("Step10 MS-007 — occurrence ledger retention", () => {
  it("publishes at most maxEvents and keeps distinct occurrence keys until cap", () => {
    const candles = longOscillatingSeries(220);
    const swings = detectSwings(candles, candles.length, params, false, {
      skipMaxSwingsCap: true,
    });
    const { events, eventDecisions } = detectStructureEventsCausal(
      candles,
      candles.length,
      swings,
      params,
      false,
    );
    expect(events.length).toBeLessThanOrEqual(params.maxEvents);
    const keys = events.map((e) => e.eventKey);
    expect(new Set(keys).size).toBe(keys.length);
    // Full causal log may exceed publication cap; truncation is tip retention only.
    expect(eventDecisions.length).toBeGreaterThanOrEqual(events.length);
  });

  it("event status domain remains occurrence statuses (no supersession FSM fields)", () => {
    const candles = longOscillatingSeries(120);
    const swings = detectSwings(candles, candles.length, params, false, {
      skipMaxSwingsCap: true,
    });
    const { events } = detectStructureEventsCausal(
      candles,
      candles.length,
      swings,
      params,
      false,
    );
    for (const ev of events) {
      expect(["CONFIRMED", "CANDIDATE"]).toContain(ev.status);
      expect(ev).not.toHaveProperty("lifecycle");
      expect(ev).not.toHaveProperty("invalidated");
      expect(ev).not.toHaveProperty("supersededBy");
    }
  });

  it("dedupes identical occurrence keys rather than inventing supersession", () => {
    const candles = longOscillatingSeries(160);
    const swings = detectSwings(candles, candles.length, params, false, {
      skipMaxSwingsCap: true,
    });
    const { eventDecisions } = detectStructureEventsCausal(
      candles,
      candles.length,
      swings,
      params,
      false,
    );
    const keys = eventDecisions.map((d) => d.eventKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
