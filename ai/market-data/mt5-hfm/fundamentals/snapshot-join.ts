import { computeNumericSurprise } from "../mif/analysis/external-market-intelligence/surprise.js";
import { lifecycle, digest, utc, selectEconomicEvents } from "./authority.js";
import { assessEventRisk } from "../mif/analysis/external-market-intelligence/event-risk.js";
import { resolveExternalMarketIntelligencePolicy } from "../mif/analysis/external-market-intelligence/policies.js";
/**
 * Cache-only snapshot join — never performs live provider HTTP.
 */
import {
  HFM_FUNDAMENTALS_MAX_EVENTS_PER_PACKAGE,
  HFM_FUNDAMENTALS_PACKAGE_CONTRACT_ID,
  HFM_FUNDAMENTALS_PACKAGE_CONTRACT_VERSION,
  HFM_FUNDAMENTALS_STALE_AFTER_MS,
  type HfmEconomicFreshness,
  type HfmFundamentalsAvailability,
} from "./contracts.js";
import { economicCalendarGateAvailability } from "./gate.js";
import {
  buildEventImpactSummary,
  catalogLegs, currenciesInSymbol,
  normalizeHfmSymbol,
} from "./impact.js";
import { getHfmFundamentalsStorage, hashFundamentalsPackageId } from "./storage.js";
import type { HfmFundamentalsPackage } from "./types.js";

export interface BuildFundamentalsPackageInput {
  snapshotId: string;
  symbol: string;
  asOfUtc?: string;
  /** When true, persist package under snapshots/ */
  instrument?: import("../mif/canonical/instrument.js").MifCanonicalInstrument|null;
  persist?: boolean;
}

const proofs = new WeakMap<object,string>();
function seal(pkg:HfmFundamentalsPackage){
  proofs.set(pkg,digest(pkg));
  return pkg;
}
export function verifiedEconomicPackage(pkg:HfmFundamentalsPackage){
  return proofs.has(pkg) && pkg.events.length<=4096 && proofs.get(pkg)===digest(pkg);
}
export async function buildHfmFundamentalsPackageForSnapshot(
  input: BuildFundamentalsPackageInput,
): Promise<HfmFundamentalsPackage> {
  const snapshotId = String(input.snapshotId ?? "").trim();
  const symbol = normalizeHfmSymbol(input.symbol);
  const asOfUtc = input.asOfUtc ?? new Date().toISOString();
  const gate = economicCalendarGateAvailability();

  const base = {
    contractId: HFM_FUNDAMENTALS_PACKAGE_CONTRACT_ID,
    contractVersion: HFM_FUNDAMENTALS_PACKAGE_CONTRACT_VERSION,
    packageId: hashFundamentalsPackageId([snapshotId, symbol, asOfUtc, gate]),
    snapshotId,
    symbol,
    asOfUtc,
    rankingUnaffected: true as const,
    informationalOnly: true as const,
    placesOrders: false as const,
    mutatesBroker: false as const,
    acceptsForExecution: false as const,
  };

  if (gate === "LICENSING_BLOCKED" || gate === "NOT_CONFIGURED") {
    const pkg: HfmFundamentalsPackage = {
      ...base,
      availability: gate,
      freshness: "DISABLED",
      completeness: "DISABLED",
      providerId: null,
      eventIds: [],
      events: [],
      impacts: [],
      attribution: null,
      qualityWarnings: [
        gate === "LICENSING_BLOCKED"
          ? "LICENSING_GATE_NOT_CLEARED"
          : "PROVIDER_NOT_ENABLED",
        "EMPTY_DOES_NOT_MEAN_NO_ECONOMIC_EVENTS",
      ],
    };
    if (input.persist) await getHfmFundamentalsStorage().saveSnapshotPackage(pkg);
    return seal(pkg);
  }

  const storage = getHfmFundamentalsStorage();
  const generation=storage.readGeneration(asOfUtc);
  const state=generation?.state;
  const all=generation?.events??[];

  let availability: HfmFundamentalsAvailability = "OK";
  let freshness: HfmEconomicFreshness = "UNKNOWN";
  const warnings: string[] = ["INTERVAL_COVERAGE_UNPROVEN"];

  if (!state?.lastSuccessAtUtc || all.length === 0) {
    availability = "UNAVAILABLE";
    freshness = "UNKNOWN";
    warnings.push("NO_CACHED_CALENDAR");
    warnings.push("EMPTY_DOES_NOT_MEAN_NO_ECONOMIC_EVENTS");
  } else {
    const age = utc(asOfUtc) - utc(state.lastSuccessAtUtc);
    if (!Number.isFinite(age) || age<0 || age > HFM_FUNDAMENTALS_STALE_AFTER_MS) {
      availability = "STALE";
      freshness = "STALE";
      warnings.push("CACHE_STALE");
      warnings.push("STALE_NOT_LABELLED_CURRENT");
    } else {
      freshness = "FRESH";
    }
  }

  const legs=input.instrument ? catalogLegs(symbol,input.instrument) : currenciesInSymbol(symbol);
  if(!input.instrument) warnings.push("REFERENCE_ONLY_NO_CATALOG");
  else if (!legs.length) warnings.push("CATALOG_SCOPE_UNRESOLVED");
  const relevant = all.filter(e=>legs.includes(e.currency.toUpperCase()));
  if (availability === "OK" && relevant.length === 0) {
    availability = "EMPTY";
    warnings.push("NO_MATCHING_EVENTS_FOR_SYMBOL");
  } else if (availability === "OK" && relevant.some((e) => e.completeness !== "COMPLETE")) {
    availability = "PARTIAL";
  }

  const risk=assessEventRisk({events:relevant,asOfUtc,policy:resolveExternalMarketIntelligencePolicy()});
  relevant.sort((a,b)=>Number(b.eventId===risk.governingEventId)-Number(a.eventId===risk.governingEventId) ||
    Math.abs(a.scheduledTs*1000-utc(asOfUtc))-Math.abs(b.scheduledTs*1000-utc(asOfUtc)) || a.eventId.localeCompare(b.eventId));
  if (relevant.length>40) warnings.push("DISPLAY_LIMIT_40");
  if (relevant.some(e=>e.qualityWarnings.includes("REVISION_SOURCE_ORDER_UNKNOWN"))) warnings.push("REVISION_SOURCE_ORDER_UNKNOWN");
  for (const e of relevant) {
    e.freshness = freshness === "STALE" ? "STALE" : e.freshness;
  }

  const pkg: HfmFundamentalsPackage = {
    ...base,
    packageId:digest({base,instrument:input.instrument??null,generation:generation?.generation,relevant,availability,freshness,warnings}),
    availability,
    freshness,
    completeness:
      relevant.length === 0
        ? availability === "UNAVAILABLE" || availability === "STALE"
          ? "EMPTY"
          : "EMPTY"
        : availability === "PARTIAL"
          ? "PARTIAL"
          : "COMPLETE",
    providerId: "SHOWMYTRADES",
    eventIds: relevant.map((e) => e.eventId),
    events: relevant,
    impacts: relevant.map(buildEventImpactSummary),
    attribution: state?.attribution ?? null,
    qualityWarnings: warnings,
  };

  if (input.persist) await storage.saveSnapshotPackage(pkg);
  return seal(pkg);
}

/** Summarize for unified AI input — bounded, no secrets. */
function numericText(s:string) {
  return typeof s==="string" && /^[+-]?\d{1,24}(?:\.\d{1,15})?\s?(?:%|pp|bps?|[KMB]|count|persons|points|USD|GBP|EUR|JPY)?$/i.test(s)?s:null;
}
export function summarizeFundamentalsForUnifiedInput(pkg: HfmFundamentalsPackage): Record<string, unknown> {
  const eligible=selectEconomicEvents(pkg.events,pkg.asOfUtc);
  const risk=assessEventRisk({events:eligible,asOfUtc:pkg.asOfUtc,policy:resolveExternalMarketIntelligencePolicy()});
  eligible.sort((a,b)=>Number(b.eventId===risk.governingEventId)-Number(a.eventId===risk.governingEventId));
  const display=eligible.slice(0,8);
  return {
    projectionVersion:"2.0.0", risk:pkg.freshness==="FRESH"&&eligible.length?risk.riskClass:"UNKNOWN_EVENT_RISK", governingEventId:risk.governingEventId?digest(risk.governingEventId):null,
    coverage:"INTERVAL_UNPROVEN",direction:"WITHHELD",omittedCount:eligible.length-display.length,
    contractId: pkg.contractId,
    contractVersion: pkg.contractVersion,
    packageId: pkg.packageId,
    snapshotId: pkg.snapshotId,
    symbol: pkg.symbol,
    asOfUtc: pkg.asOfUtc,
    availability: pkg.availability,
    freshness: pkg.freshness,
    completeness: pkg.completeness,
    providerId: pkg.providerId,
    rankingUnaffected: true,
    informationalOnly: true,
    qualityWarnings: pkg.qualityWarnings.slice(0, 20),
    attribution: pkg.attribution ? "Economic calendar by ShowMyTrades" : null,
    eventCount: pkg.events.length,
    events: display.map((e) => ({
      lifecycle:lifecycle(e,pkg.asOfUtc),eventId:digest(e.eventId), revisionId:e.revisionId,firstSeenAtUtc:e.firstSeenAtUtc,
      publishedAtUtc:e.publishedAtUtc,availability:"SYSTEM_FIRST_SEEN",
      currency:e.currency, category:e.category,impact:e.impact,scheduledAtUtc:e.scheduledAtUtc,
      forecast:numericText(e.forecast),actual:numericText(e.actual),previous:numericText(e.previous),
      surprise:computeNumericSurprise(e.forecast,e.actual),status:e.status,confidence:e.confidence,
      period:/^[0-9QHM .-]{1,20}$/.test(e.period)?e.period:null,
      qualityWarnings: e.qualityWarnings.slice(0, 8),
    })),
    impacts: display.map(buildEventImpactSummary).map((i) => ({
      eventId: digest(i.eventId),
      importance: i.importance,
      relevantInstruments: i.relevantInstruments.slice(0, 12),
      forecastAvailable: i.forecastAvailable,
      previousAvailable: i.previousAvailable,
      actualAvailable: i.actualAvailable,
      surprise: i.surprise,
      directionalImplication: "UNSPECIFIED",
    })),
  };
}
