import { createHash } from "node:crypto";
import type { HfmEconomicEvent as Event } from "./types.js";
import { stableSerialize } from "../mif/quality/stable-identity.js";

export const digest = (value: unknown) => createHash("sha256").update(stableSerialize(value)).digest("hex");

export function utc(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)) return NaN;
  const t = Date.parse(value);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0,19) === value.slice(0,19) ? t : NaN;
}

export function validClock(e: Event) {
  return Number.isSafeInteger(e.scheduledTs) && Math.floor(utc(e.scheduledAtUtc)/1000) === e.scheduledTs &&
    Number.isFinite(utc(e.retrievedAtUtc)) && (!e.publishedAtUtc || Number.isFinite(utc(e.publishedAtUtc)));
}

export function material(e: Event) {
  const { retrievedAtUtc, freshness, revisionId, firstSeenAtUtc, ...content } = e;
  return digest(content);
}

export function lifecycle(e:Event, cutoff:string) {
  const until=utc(e.scheduledAtUtc)-utc(cutoff);
  if(!Number.isFinite(until)||e.status==="unknown")return "UNKNOWN";
  if(e.status==="cancelled")return "CANCELLED";
  if(e.qualityWarnings.includes("REVISION_SOURCE_ORDER_UNKNOWN"))return "CONFLICT";
  if(e.status==="released" && e.actual && until<=0)
    return e.revisionOfEventId||e.revisedPrevious?"REVISED_OBSERVATION":"RELEASE_OBSERVED";
  if(until>0)return until<=7200000?"IMMINENT":"UPCOMING";
  if(until===0)return "SCHEDULE_REACHED";
  if(until< -259200000)return "WARNING_EXPIRED";
  return "PUBLICATION_PENDING";
}

// First seen establishes local knowledge only. A later receipt cannot order competing actuals.
export function selectEconomicEvents(rows: readonly Event[], asOfUtc: string) {
  const cutoff = utc(asOfUtc);
  const groups = new Map<string, Event[]>();
  if (!Number.isFinite(cutoff) || cutoff > Date.now()) return [];
  for (const e of rows) {
    if (e.providerId !== "SHOWMYTRADES" || !e.eventId || !validClock(e) ||
        utc(e.retrievedAtUtc) > cutoff || (e.publishedAtUtc && utc(e.publishedAtUtc) > cutoff)) continue;
    const group = groups.get(e.eventId) ?? [];
    group.push(e);
    groups.set(e.eventId,group);
  }
  const selected: Event[] = [];
  for (const group of groups.values()) {
    const versions = group.slice().sort((a,b) => utc(b.retrievedAtUtc)-utc(a.retrievedAtUtc) || material(a).localeCompare(material(b)));
    const latest = versions[0]!;
    const results = versions.filter(e=>e.status === "released" && e.actual);
    const conflict = results.length > 1 && new Set(results.map(e=>digest([e.actual,e.previous,e.revisedPrevious,e.period,e.unit]))).size > 1;
    const tied = versions.some(e=>e !== latest && utc(e.retrievedAtUtc)===utc(latest.retrievedAtUtc) && material(e)!==material(latest));
    const ordered = results.every(e=>Number.isSafeInteger(e.sourceSequence) && e.sourceSequence! >= 0);
    const winner = conflict && ordered ? results.slice().sort((a,b)=>b.sourceSequence!-a.sourceSequence!)[0] : undefined;
    const ambiguous = tied || (conflict && (!winner || results.some(e=>e.sourceSequence===winner.sourceSequence && material(e)!==material(winner))));
    const e = !ambiguous && winner && latest.status==="released" ? winner : latest;
    const allowed = !ambiguous && e.status==="released" && utc(e.scheduledAtUtc)<=cutoff &&
      e.confidence!=="sources_disagree" && !!e.actual;
    const reasons = ambiguous ? ["REVISION_SOURCE_ORDER_UNKNOWN"] : !allowed ? ["RELEASE_WITHHELD"] : [];
    selected.push({...e, revisionId:e.revisionId ?? material(e),firstSeenAtUtc:e.firstSeenAtUtc ?? e.retrievedAtUtc,
      actual:allowed?e.actual:"", previous:ambiguous?"":e.previous, forecast:ambiguous?"":e.forecast,
      revisedPrevious:allowed?e.revisedPrevious:null,
      qualityWarnings:[...new Set([...e.qualityWarnings,...reasons])].sort()});
  }
  return selected.sort((a,b)=>a.eventId.localeCompare(b.eventId));
}
