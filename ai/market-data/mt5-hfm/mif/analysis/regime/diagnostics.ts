/**
 * Phase 5 Step 5.2 — market regime diagnostics.
 */
import type { MifMarketRegimeDiagnostics, MifRegimeStructureMode } from "./types.js";

export function buildMarketRegimeDiagnostics(input: {
  reason: string;
  closedBarCount: number;
  confirmedSwingCount: number;
  atrMethodId: string;
  atrValue: number | null;
  atrPeriod: number;
  structureMode?: MifRegimeStructureMode;
  graphIdentity?: string | null;
  consumedSeriesIdentity?: string | null;
  consumerAsOfSec?: number | null;
  coverageLimitations?: readonly string[];
}): MifMarketRegimeDiagnostics {
  return {
    overallStatusReason: input.reason,
    closedBarCount: input.closedBarCount,
    confirmedSwingCount: input.confirmedSwingCount,
    atrMethodId: input.atrMethodId,
    atrValue: input.atrValue,
    atrPeriod: input.atrPeriod,
    structureMode: input.structureMode ?? "NONE",
    graphIdentity: input.graphIdentity ?? null,
    consumedSeriesIdentity: input.consumedSeriesIdentity ?? null,
    consumerAsOfSec: input.consumerAsOfSec ?? null,
    coverageLimitations: input.coverageLimitations ?? [],
  };
}
