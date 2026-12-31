/**
 * Preserve conflicts between optional technical bias and fundamental context.
 * Never averages into a forced directional decision.
 */
import type {
  HfmEventRiskClass,
  HfmTechnicalFundamentalAlignment,
} from "./types.js";

export function classifyTechnicalFundamentalAlignment(input: {
  technicalBias: "BULLISH" | "BEARISH" | "NEUTRAL" | "MIXED" | "UNKNOWN" | null;
  fundamentalBias: "BULLISH" | "BEARISH" | "NEUTRAL" | "MIXED" | "UNKNOWN" | null;
  eventRisk: HfmEventRiskClass;
  hasFundamentalEvents: boolean;
}): HfmTechnicalFundamentalAlignment {
  if (!input.hasFundamentalEvents) {
    return "INSUFFICIENT_FUNDAMENTAL_DATA";
  }

  const tech = input.technicalBias;
  const fund = input.fundamentalBias;

  if (
    input.eventRisk === "HIGH_EVENT_RISK"
    || input.eventRisk === "ELEVATED_EVENT_RISK"
  ) {
    // Elevated event risk can coexist with alignment/conflict — surface risk first
    // when fundamental directional bias is unavailable.
    if (!fund || fund === "UNKNOWN" || fund === "NEUTRAL") {
      return "FUNDAMENTAL_EVENT_RISK_ELEVATED";
    }
  }

  if (!tech || tech === "UNKNOWN" || !fund || fund === "UNKNOWN") {
    if (fund === "NEUTRAL" || tech === "NEUTRAL") return "FUNDAMENTAL_CONTEXT_NEUTRAL";
    if (tech === "MIXED" || fund === "MIXED") return "MIXED_EVIDENCE";
    return "INSUFFICIENT_FUNDAMENTAL_DATA";
  }

  if (tech === "MIXED" || fund === "MIXED") return "MIXED_EVIDENCE";

  if (tech === "BULLISH" && fund === "BULLISH") {
    return "TECHNICAL_AND_FUNDAMENTAL_ALIGNED_BULLISH";
  }
  if (tech === "BEARISH" && fund === "BEARISH") {
    return "TECHNICAL_AND_FUNDAMENTAL_ALIGNED_BEARISH";
  }
  if (tech === "BULLISH" && fund === "BEARISH") {
    return "TECHNICAL_BULLISH_FUNDAMENTAL_BEARISH";
  }
  if (tech === "BEARISH" && fund === "BULLISH") {
    return "TECHNICAL_BEARISH_FUNDAMENTAL_BULLISH";
  }
  if (tech === "NEUTRAL" && fund === "NEUTRAL") {
    return "FUNDAMENTAL_CONTEXT_NEUTRAL";
  }
  if (
    input.eventRisk === "HIGH_EVENT_RISK"
    || input.eventRisk === "ELEVATED_EVENT_RISK"
  ) {
    return "FUNDAMENTAL_EVENT_RISK_ELEVATED";
  }
  return "MIXED_EVIDENCE";
}

/**
 * Fundamental directional bias is intentionally conservative.
 * Surprises alone do NOT imply currency bullish/bearish without indicator taxonomy —
 * return NEUTRAL/UNKNOWN rather than inventing macro interpretation.
 */
export function deriveFundamentalBias(input: {
  votes?: readonly EconomicVote[];
  releasedWithSurprise: number;
  hasRelevantEvents: boolean;
}): "BULLISH" | "BEARISH" | "NEUTRAL" | "MIXED" | "UNKNOWN" {
  return input.hasRelevantEvents ? interpretEconomicEvidence(input.votes??[]) : 'UNKNOWN';
}
export interface InterpretationRule {
  version:string;
  series:string;
  unit:string;
  basis:string;
  regime:string;
  currency:string;
  polarity:"SUPPORTIVE"|"ADVERSE";
}
export interface EconomicVote {
  releaseId:string;
  dependency:string;
  series:string;
  unit:string;
  period:string;
  basis:string;
  regime:string;
  currency:string;
  leg:"BASE"|"QUOTE";
  direction:"ABOVE_FORECAST"|"BELOW_FORECAST"|"IN_LINE";
  eligible:boolean;
}

// No production polarity has been approved. The explicit rule argument is for isolated policy evaluation.
export const approvedRules: readonly InterpretationRule[] = Object.freeze([]);
export function interpretEconomicEvidence(votes:readonly EconomicVote[],rules:readonly InterpretationRule[]=approvedRules) {
  const groups=new Map<string,number>();
  const used=new Map<string,number>();
  for(const v of votes) {
    if(!v.eligible || !v.period || !v.dependency || !v.releaseId || !["BASE","QUOTE"].includes(v.leg))continue;
    const matches=rules.filter(r=>r.version && r.series && r.series===v.series && r.unit && r.unit===v.unit &&
      r.basis && r.basis===v.basis && r.regime && r.regime===v.regime && r.currency===v.currency &&
      ["SUPPORTIVE","ADVERSE"].includes(r.polarity));
    if(matches.length!==1 || !["IN_LINE","ABOVE_FORECAST","BELOW_FORECAST"].includes(v.direction))continue;
    const sign=(v.direction==="IN_LINE"?0:v.direction==="ABOVE_FORECAST"?1:-1)*
      (matches[0]!.polarity==="SUPPORTIVE"?1:-1)*(v.leg==="BASE"?1:-1);
    if(used.has(v.releaseId)){
      if(used.get(v.releaseId)!==sign)return "MIXED";
      continue;
    }
    used.set(v.releaseId,sign);
    if(groups.has(v.dependency)&&groups.get(v.dependency)!==sign)return "MIXED";
    groups.set(v.dependency,sign);
  }
  const signs=new Set(groups.values());
  if(!signs.size)return "UNKNOWN";
  if(signs.has(1)&&signs.has(-1))return "MIXED";
  return signs.has(1)?"BULLISH":signs.has(-1)?"BEARISH":"NEUTRAL";
}
