import { computeNumericSurprise } from "../mif/analysis/external-market-intelligence/surprise.js";
/**
 * Deterministic currency/instrument relevance — informational only.
 * Never produces BUY/SELL ranking inputs.
 */
import type { HfmEconomicEvent, HfmEventImpactSummary } from "./types.js";

const MAJOR_PAIRS = [
  "EURUSD",
  "GBPUSD",
  "USDJPY",
  "USDCHF",
  "USDCAD",
  "AUDUSD",
  "NZDUSD",
  "EURGBP",
  "EURJPY",
  "GBPJPY",
  "AUDJPY",
  "CADJPY",
  "CHFJPY",
  "EURAUD",
  "EURCAD",
  "EURNZD",
  "GBPAUD",
  "GBPCAD",
  "GBPNZD",
  "AUDCAD",
  "AUDNZD",
  "CADCHF",
  "NZDCAD",
  "AUDCHF",
  "NZDCHF",
  "XAUUSD",
] as const;

export function normalizeHfmSymbol(symbol: string): string {
  return String(symbol ?? "").trim().toUpperCase();
}

import type { MifCanonicalInstrument } from "../mif/canonical/instrument.js";

export function catalogLegs(symbol:string, row?:MifCanonicalInstrument|null):string[] {
  if (!row || row.providerId!=="HFM_MT5" || !row.catalogVersion ||
      normalizeHfmSymbol(symbol)!==row.providerSymbol || !row.metadataComplete) return [];
  const base=normalizeHfmSymbol(row.baseCurrency??"");
  const quote=normalizeHfmSymbol(row.quoteCurrency??"");
  // HFM reports the settlement currency on both sides of spot gold.
  // This admits settlement relevance only, never an inferred directional leg.
  if (row.providerSymbol === "XAUUSD" && base === "USD" && quote === "USD") return [quote];
  if (!/^[A-Z]{3}$/.test(base) || !/^[A-Z]{3}$/.test(quote) || base===quote ||
      !row.providerSymbol.includes(base+quote)) return [];
  return [base,quote];
}

/** Currencies present in a symbol like EURUSD or XAUUSD. */
export function currenciesInSymbol(symbol: string): string[] {
  const s = normalizeHfmSymbol(symbol);
  if (!MAJOR_PAIRS.some(p=>p===s)) return [];
  return [s.slice(0,3),s.slice(3)];
}

export function instrumentsForCurrency(currency: string): string[] {
  const c = currency.toUpperCase();
  if (c === "USD") {
    return MAJOR_PAIRS.filter(
      (p) => p.includes("USD") || p === "XAUUSD",
    ) as unknown as string[];
  }
  return MAJOR_PAIRS.filter((p) => p.includes(c)) as unknown as string[];
}

export function eventRelevantToSymbol(event: HfmEconomicEvent, symbol: string): boolean {
  const ccy = event.currency.toUpperCase();
  const parts = currenciesInSymbol(symbol);
  return parts.includes(ccy);
}

export function importanceFromImpact(impact: string): HfmEventImpactSummary["importance"] {
  const i = impact.toLowerCase();
  if (i === "high") return "HIGH";
  if (i === "medium") return "MEDIUM";
  if (i === "low") return "LOW";
  if (i === "holiday") return "HOLIDAY";
  return "UNKNOWN";
}

/**
 * Surprise only when both forecast and actual are non-empty strings.
 * Does not invent numeric comparison when units are ambiguous — returns raw note.
 */
export function computeSurpriseNote(forecast: string, actual: string): {
  surprise: string | null;
  comparable: boolean;
} {
  const value=computeNumericSurprise(forecast,actual);
  return {surprise:value.comparable?value.note:null, comparable:value.comparable};
}

export function buildEventImpactSummary(event: HfmEconomicEvent): HfmEventImpactSummary {
  const { surprise, comparable } = computeSurpriseNote(event.forecast, event.actual);
  return {
    eventId: event.eventId,
    importance: importanceFromImpact(event.impact),
    relevantCurrencies: [event.currency.toUpperCase()],
    relevantInstruments: instrumentsForCurrency(event.currency),
    forecastAvailable: Boolean(event.forecast?.trim()),
    previousAvailable: Boolean(event.previous?.trim()),
    actualAvailable: Boolean(event.actual?.trim()),
    surprise,
    surpriseComparable: comparable,
    directionalImplication: "UNSPECIFIED",
    volatilityWindowNote:
      "Potential volatility around scheduledAtUtc ±60m — informational only; not a trade signal.",
  };
}

export function filterEventsForSymbol(
  events: HfmEconomicEvent[],
  symbol: string,
  max = 40,
): HfmEconomicEvent[] {
  return events.filter((e) => eventRelevantToSymbol(e, symbol)).slice(0, max);
}
