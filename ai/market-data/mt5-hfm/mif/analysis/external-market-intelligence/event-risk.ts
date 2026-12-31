/**
 * Deterministic event-risk from validated calendar events.
 * Importance + proximity only — does not claim volatility or direction.
 */
import type { HfmEconomicEvent } from "../../../fundamentals/types.js";
import { importanceFromImpact } from "../../../fundamentals/impact.js";
import type { HfmEventRiskAssessment, MifExternalMarketIntelligencePolicy } from "./types.js";
import { MIF_EXTERNAL_MARKET_MODEL_VERSION } from "./contracts.js";

function isCancelledOrUnknown(status: string): boolean {
  const s = status.toLowerCase();
  return s === "cancelled" || s === "unknown";
}

function isReleased(status: string): boolean {
  return status.toLowerCase() === "released";
}

export function assessEventRisk(input: {
  events: readonly HfmEconomicEvent[];
  asOfUtc: string;
  policy: MifExternalMarketIntelligencePolicy;
}): HfmEventRiskAssessment {
  const asOfMs = Date.parse(input.asOfUtc);
  if (!Number.isFinite(asOfMs)) {
    return {
      riskClass: "UNKNOWN_EVENT_RISK",
      asOfUtc: input.asOfUtc,
      relevantEventIds: [],
      nearestEventId: null,
      nearestEventTitle: null,
      nearestScheduledAtUtc: null,
      msUntilNearest: null,
      explanation: "invalid asOfUtc",
      methodologyVersion: MIF_EXTERNAL_MARKET_MODEL_VERSION,
      doesNotGuaranteeVolatility: true,
      doesNotImplyDirection: true,
    };
  }

  const usable = input.events.filter((e) => !isCancelledOrUnknown(e.status));
  if (!usable.length) {
    return {
      riskClass: "NO_RELEVANT_EVENT",
      asOfUtc: input.asOfUtc,
      relevantEventIds: [],
      nearestEventId: null,
      nearestEventTitle: null,
      nearestScheduledAtUtc: null,
      msUntilNearest: null,
      explanation: "no relevant non-cancelled events",
      methodologyVersion: MIF_EXTERNAL_MARKET_MODEL_VERSION,
      doesNotGuaranteeVolatility: true,
      doesNotImplyDirection: true,
    };
  }

  const rank = (e:HfmEconomicEvent) => {
    const ms=Math.abs(e.scheduledTs*1000-asOfMs);
    const imp=importanceFromImpact(e.impact);
    const p=input.policy;
    if(!e.scheduledAtUtc || !Number.isFinite(ms) || Math.floor(Date.parse(e.scheduledAtUtc)/1000)!==e.scheduledTs || imp==="UNKNOWN")return 1;
    if(isReleased(e.status))return 0;
    if(imp==="HIGH")return ms<=p.highRiskWindowMs?4:ms<=p.elevatedRiskWindowMs?3:ms<=p.moderateRiskWindowMs?2:0;
    return imp==="MEDIUM"&&ms<=p.highRiskWindowMs?3:0;
  };
  const distance=(e:HfmEconomicEvent)=>Math.abs(e.scheduledTs*1000-asOfMs);
  const sorted=usable.slice().sort((a,b)=>distance(a)-distance(b)||a.eventId.localeCompare(b.eventId));
  const nearest=sorted[0]!;
  const governing=sorted.reduce((a,b)=>rank(a)>=rank(b)?a:b);
  const classes=["LOW_EVENT_RISK","UNKNOWN_EVENT_RISK","MODERATE_EVENT_RISK","ELEVATED_EVENT_RISK","HIGH_EVENT_RISK"] as const;
  const riskClass=classes[rank(governing)]!;
  return {
    riskClass,asOfUtc:input.asOfUtc,
    governingEventId:governing.eventId,
    relevantEventIds:[...new Set(sorted.map(e=>e.eventId))],
    nearestEventId:nearest.eventId,
    nearestEventTitle:nearest.title,
    nearestScheduledAtUtc:nearest.scheduledAtUtc,
    msUntilNearest:nearest.scheduledTs*1000-asOfMs,
    explanation:"Highest applicable importance/proximity class across eligible events",
    methodologyVersion:MIF_EXTERNAL_MARKET_MODEL_VERSION,
    doesNotGuaranteeVolatility:true,doesNotImplyDirection:true,
  };
}
