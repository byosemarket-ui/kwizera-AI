/** Controlled fixtures for Phase 13 targeted verification. Not broker observations. */
import { mkdirSync, writeFileSync } from "node:fs";
import {
  assessMifDataIntegrity,
  assessMifMarketRegime,
  assessMifMarketStructure,
  assessMifMomentum,
  baseCanonicalCandle,
  sourceObservationDigest,
  type MifCanonicalCandle,
} from "../../../../../ai/market-data/mt5-hfm/mif/index";
import type { HfmDeepTechnicalTimeframeBundle } from "../../../../../ai/market-data/mt5-hfm/mif/analysis/deep-technical-intelligence/types";

export const STEP: Record<string, number> = {
  M1: 60, M3: 180, M5: 300, M15: 900, M30: 1800, H1: 3600,
  H2: 7200, H4: 14400, H6: 21600, H12: 43200, D1: 86400, W1: 604800,
};
export const AT = "2024-01-03T10:00:01.000Z";
export type Dir = "BULLISH" | "BEARISH";

export function candles(n: number, bull: boolean, symbol = "EURUSD", tf = "H1", start = 1_700_000_000): MifCanonicalCandle[] {
  const step = STEP[tf] ?? 3600;
  const meta = symbol === "XAUUSD" ? { digits: 2, start: 2000, impulse: 0.8, pull: 0.36, wick: 0.1 }
    : symbol === "USDJPY" ? { digits: 3, start: 150, impulse: 0.08, pull: 0.036, wick: 0.01 }
      : { digits: 5, start: 1.1, impulse: 0.0008, pull: 0.00036, wick: 0.0001 };
  const round = (v: number) => Math.round(v * 10 ** meta.digits) / 10 ** meta.digits;
  const out: MifCanonicalCandle[] = [];
  let price = meta.start;
  for (let i = 0; i < n; i++) {
    const move = (bull ? 1 : -1) * (i % 10 < 6 ? meta.impulse : -meta.pull);
    const open = round(price);
    const close = round(open + move);
    const openTimeSec = start + i * step;
    const closeTimeSec = openTimeSec + step;
    const iso = new Date(closeTimeSec * 1000).toISOString();
    out.push(baseCanonicalCandle({
      providerSymbol: symbol, timeframe: tf, openTimeSec, closeTimeSec, open,
      high: round(Math.max(open, close) + meta.wick),
      low: round(Math.min(open, close) - meta.wick),
      close, tickVolume: 100, realVolume: null, collapsedVolume: null, volumeType: "tick",
      spread: 2, candleState: "CLOSED", priceBasis: "bid", timebase: "UTC", timezoneOffsetSec: 0,
      brokerTimestampSec: openTimeSec, receivedAt: iso, availableAt: iso, availabilityStatus: "KNOWN",
      sourceDialect: "hfm.historical-bar", sourceProvenance: "fixture", sourceMode: "HISTORICAL",
      sourceDataQuality: "ok", validation: { status: "ok", errors: [], warnings: [] }, instrument: null,
    }));
    price = close;
  }
  return out;
}

export function bundleFrom(rows: MifCanonicalCandle[], symbol = "EURUSD", tf = "H1"): HfmDeepTechnicalTimeframeBundle {
  const quality = { kind: "step1-data-integrity" as const, assessment: assessMifDataIntegrity({ candles: rows, providerSymbol: symbol, timeframe: tf }) };
  return {
    timeframe: tf,
    sourceObservationDigest: sourceObservationDigest(rows),
    tipCandleState: rows[rows.length - 1]!.candleState,
    integrity: quality.assessment,
    marketStructure: assessMifMarketStructure({ candles: rows, providerSymbol: symbol, timeframe: tf, quality }),
  };
}

const cache = new Map<string, HfmDeepTechnicalTimeframeBundle>();
export function structureBundle(bull: boolean, symbol = "EURUSD", tf = "H1"): HfmDeepTechnicalTimeframeBundle {
  const key = `${bull}:${symbol}:${tf}`;
  if (!cache.has(key)) cache.set(key, bundleFrom(candles(80, bull, symbol, tf), symbol, tf));
  return structuredClone(cache.get(key)!);
}

/** Controlled mutation of an existing engine assessment; used only to select a directional primitive. */
export function withMomentum(b: HfmDeepTechnicalTimeframeBundle, direction: "UP" | "DOWN" | "FLAT", symbol = "EURUSD"): HfmDeepTechnicalTimeframeBundle {
  const rows = candles(80, direction !== "DOWN", symbol, b.timeframe);
  const quality = { kind: "step1-data-integrity" as const, assessment: b.integrity! };
  const momentum = assessMifMomentum({ candles: rows, providerSymbol: symbol, timeframe: b.timeframe, quality });
  return {
    ...b,
    momentum: {
      ...momentum,
      status: "WARNING",
      direction,
      confirmedEligible: true,
      qualityRef: b.marketStructure?.qualityRef ?? momentum.qualityRef,
    } as typeof momentum,
  };
}

export function withRegime(b: HfmDeepTechnicalTimeframeBundle, direction: "UP" | "DOWN" | "NEUTRAL", symbol = "EURUSD"): HfmDeepTechnicalTimeframeBundle {
  const rows = candles(80, direction !== "DOWN", symbol, b.timeframe);
  const quality = { kind: "step1-data-integrity" as const, assessment: b.integrity! };
  const regime = assessMifMarketRegime({ candles: rows, providerSymbol: symbol, timeframe: b.timeframe, quality, marketStructure: b.marketStructure ?? undefined });
  return {
    ...b,
    regime: {
      ...regime,
      status: "WARNING",
      direction,
      qualityRef: b.marketStructure?.qualityRef ?? regime.qualityRef,
    } as typeof regime,
  };
}

export function mtf(
  higher: string,
  intermediate: string,
  lower: string,
  symbol = "EURUSD",
  relation?: string,
): any {
  const known = [higher, intermediate, lower].filter((d) => d === "UP" || d === "DOWN");
  const rel = relation ?? (known.length === 0 ? "INSUFFICIENT_DATA"
    : new Set(known).size > 1 ? "CONFLICT"
      : known.length === 1 ? "PARTIAL_ALIGNMENT" : "ALIGNMENT");
  return {
    status: "VALID",
    providerId: "HFM_MT5",
    providerSymbol: symbol,
    assessmentId: "mtf:controlled",
    inputIdentity: "controlled-mtf-input",
    contexts: [],
    directional: { relation: rel, higherDirection: higher, intermediateDirection: intermediate, lowerDirection: lower, opposingTimeframes: [], supportingTimeframes: [], explanation: "controlled fixture" },
    higherSummary: { band: "HIGHER", timeframesPresent: ["H4"], timeframesMissing: [], consensusDirection: higher, consensusStructure: "UNKNOWN" },
    intermediateSummary: { band: "INTERMEDIATE", timeframesPresent: ["H1"], timeframesMissing: [], consensusDirection: intermediate, consensusStructure: "UNKNOWN" },
    lowerSummary: { band: "LOWER", timeframesPresent: ["M15"], timeframesMissing: [], consensusDirection: lower, consensusStructure: "UNKNOWN" },
    conflicts: { disagreeingTimeframes: [] },
  };
}

export function save(name: string, value: unknown): void {
  const dir = process.env.P13_EVIDENCE_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/${name}`, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}

export function csv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: unknown) => {
    const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [keys.join(","), ...rows.map((r) => keys.map((k) => cell(r[k])).join(","))].join("\n") + "\n";
}
