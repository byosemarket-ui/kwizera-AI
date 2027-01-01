import type { MifDeepTechnicalIntelligenceAssessment as Dti } from "../deep-technical-intelligence/types.js";
import {buildHfmFundamentalsPackageForSnapshot, summarizeFundamentalsForUnifiedInput} from "../../../fundamentals/snapshot-join.js";
import {catalogLegs} from "../../../fundamentals/impact.js";
import {digest, utc} from "../../../fundamentals/authority.js";
import {assessMifExternalMarketIntelligence} from "./assess-external-market-intelligence.js";
import {adaptExternalMarketIntelligenceToEvidence} from "../../market-evidence/adapters/from-structure.js";

interface Decision {
  symbol:string;
  timeframe:string;
  cutoff:string;
  historical:boolean;
  dti:Dti|null|undefined;
  server:string|null;
  quality:unknown;
  observationDigest:string|null;
}

export function applicableTechnicalDecision(input:Decision) {
  const d=input.dti;
  if (!d || !input.server || !input.quality || !input.observationDigest ||
      d.sourceObservationDigest!==input.observationDigest || d.providerId!=="HFM_MT5" ||
      d.providerSymbol!==input.symbol || d.primaryTimeframe!==input.timeframe ||
      !catalogLegs(input.symbol,d.instrument).length || !d.inputIdentity || !d.assessmentId || !d.decisionIdentity ||
      d.assessmentTimestamp!==input.cutoff || !Number.isFinite(utc(input.cutoff)) ||
      d.evaluationScope!==(input.historical?"HISTORICAL_AS_OF":"LIVE") ||
      !["WARNING","VALID"].includes(d.status) ||
      (!input.historical && !d.marketFreshness?.currentLiveEvidenceEligible) ||
      d.decisionTimeAuthority!=="KNOWN" || d.decisionUsableTimeSec==null ||
      d.decisionUsableTimeSec*1000>utc(input.cutoff)) return null;
  return {assessmentId:d.assessmentId,overallTrendDirection:d.directionalConclusion==="SUPPORTED"?d.overallTrendDirection:"UNKNOWN" as const,
    timeframe:d.primaryTimeframe,decision:d.decisionIdentity,scope:d.evaluationScope,source:d.sourceObservationDigest,
    inputIdentity:d.inputIdentity,server:input.server,qualityDigest:digest(input.quality),cutoff:input.cutoff};
}

/** Same-request reasons for a withheld technical binding. Does not admit analysis. */
export function technicalBindingWithheldReasons(input:Decision): string[] {
  const reasons:string[]=[];
  const d=input.dti;
  if (!d) reasons.push("DTI_ABSENT");
  if (!input.server) reasons.push("CATALOG_SERVER_ABSENT");
  if (!input.quality) reasons.push("QUALITY_ABSENT");
  if (!input.observationDigest) reasons.push("OBSERVATION_DIGEST_ABSENT");
  if (!Number.isFinite(utc(input.cutoff))) reasons.push("CUTOFF_INVALID");
  if (d) {
    if (d.sourceObservationDigest!==input.observationDigest) reasons.push("OBSERVATION_DIGEST_MISMATCH");
    if (d.providerId!=="HFM_MT5") reasons.push("PROVIDER_MISMATCH");
    if (d.providerSymbol!==input.symbol) reasons.push("SYMBOL_MISMATCH");
    if (d.primaryTimeframe!==input.timeframe) reasons.push("TIMEFRAME_MISMATCH");
    if (!catalogLegs(input.symbol,d.instrument).length) reasons.push("CATALOG_LEGS_ABSENT");
    if (!d.inputIdentity) reasons.push("INPUT_IDENTITY_ABSENT");
    if (!d.assessmentId) reasons.push("ASSESSMENT_ID_ABSENT");
    if (!d.decisionIdentity) reasons.push("DECISION_IDENTITY_ABSENT");
    if (d.assessmentTimestamp!==input.cutoff) reasons.push("CUTOFF_MISMATCH");
    if (d.evaluationScope!==(input.historical?"HISTORICAL_AS_OF":"LIVE")) reasons.push("SCOPE_MISMATCH");
    if (!["WARNING","VALID"].includes(d.status)) reasons.push("DTI_STATUS_"+d.status);
    if (!input.historical && !d.marketFreshness?.currentLiveEvidenceEligible) reasons.push("LIVE_EVIDENCE_INELIGIBLE");
    if (d.decisionTimeAuthority!=="KNOWN") reasons.push("DECISION_TIME_UNKNOWN");
    if (d.decisionUsableTimeSec==null) reasons.push("USABLE_TIME_ABSENT");
    else if (d.decisionUsableTimeSec*1000>utc(input.cutoff)) reasons.push("USABLE_TIME_AFTER_CUTOFF");
  }
  return reasons;
}

// In-memory binding only. Never deserialize a browser claim into an admitted decision.
const bindings=new WeakMap<object,ReturnType<typeof applicableTechnicalDecision>>();
export function bindingFor(pkg:object) { return bindings.get(pkg)??null; }

export async function economicDecision(input:Decision) {
  const technical=applicableTechnicalDecision(input);
  const pkg=await buildHfmFundamentalsPackageForSnapshot({symbol:input.symbol,
    instrument:input.dti?.instrument,snapshotId:digest([input.symbol,input.cutoff,input.timeframe,input.server]),asOfUtc:input.cutoff,persist:false});
  bindings.set(pkg,technical);
  const assessment=assessMifExternalMarketIntelligence({providerSymbol:input.symbol,assessmentTimestamp:input.cutoff,
    asOfUtc:input.cutoff,fundamentalsPackage:pkg,instrument:input.dti?.instrument??null});
  const projection={...summarizeFundamentalsForUnifiedInput(pkg),technical,assessmentId:assessment.assessmentId,
    alignment:assessment.technicalFundamentalAlignment,fundamentalBias:assessment.fundamentalBias};
  return {assessment,projection,evidence:adaptExternalMarketIntelligenceToEvidence(assessment),technical};
}

const decisions = new WeakMap<object,Awaited<ReturnType<typeof economicDecision>>>();
export function attachEconomicDecision(result:object,decision:Awaited<ReturnType<typeof economicDecision>>) {
  decisions.set(result,decision);
}
export function getEconomicDecision(result:object){return decisions.get(result)}
