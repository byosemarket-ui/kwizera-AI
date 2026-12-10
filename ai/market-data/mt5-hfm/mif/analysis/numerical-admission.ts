/**
 * Phase 6 Step 6.2 — shared numerical observation admission for A5/A6 (P06-F009/F019).
 * Reuses Phase 1–5 comparable-close and revision-availability facilities.
 */
import type { MifCanonicalCandle } from "../canonical/candle.js";
import {
  parseRevisionAvailableAtSec,
  resolveComparableClose,
} from "./market-structure/evidence-availability.js";
import { computeConsumedSeriesContentIdentity } from "./observation-identity.js";

export type NumericalAdmissionMode = "strict" | "compatibility";

export interface NumericalAdmissionResult {
  admitted: MifCanonicalCandle[];
  excludedCount: number;
  consumerAsOfSec: number | null;
  mode: NumericalAdmissionMode;
  consumedSeriesContentIdentity: string;
}

function finitePositiveInteger(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && Number.isInteger(n) && n >= 1;
}

/** Finite positive integer period gate for ROC/RSI/ATR policy inputs. */
export function isFinitePositiveIntegerPeriod(period: unknown): boolean {
  return finitePositiveInteger(period);
}

/**
 * Admit candles applicable at consumer cutoff.
 * Strict mode requires authoritative close + known revision availability + openTimeUtc.
 * Compatibility mode excludes future opens/closes/availability when known, without inventing authority.
 */
export function admitNumericalObservations(input: {
  candles: readonly MifCanonicalCandle[];
  timeframe: string;
  consumerAsOfSec: number | null;
  mode?: NumericalAdmissionMode;
  providerId?: string | null;
  providerSymbol?: string | null;
}): NumericalAdmissionResult {
  const mode: NumericalAdmissionMode = input.mode ?? "compatibility";
  const consumerAsOfSec = input.consumerAsOfSec;
  const raw = input.candles ?? [];

  if (consumerAsOfSec == null || !Number.isFinite(consumerAsOfSec)) {
    const admitted = [...raw];
    return {
      admitted,
      excludedCount: 0,
      consumerAsOfSec: null,
      mode,
      consumedSeriesContentIdentity: computeConsumedSeriesContentIdentity(
        admitted.map((c) => ({
          openTimeSec: c.openTimeSec,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        })),
        {
          providerId: input.providerId ?? null,
          providerSymbol: input.providerSymbol ?? null,
          timeframe: input.timeframe,
        },
      ),
    };
  }

  const admitted: MifCanonicalCandle[] = [];
  let excludedCount = 0;
  const strict = mode === "strict";

  for (const c of raw) {
    if (strict) {
      const openUtc = (c as { openTimeUtc?: number | null }).openTimeUtc;
      if (typeof openUtc !== "number" || !Number.isFinite(openUtc)) {
        excludedCount++;
        continue;
      }
      const avail = parseRevisionAvailableAtSec(c);
      if (avail == null) {
        excludedCount++;
        continue;
      }
      const comparable = resolveComparableClose(c, input.timeframe);
      if (
        comparable.kind !== "AUTHORITATIVE_CLOSE"
        || comparable.closeSec == null
        || comparable.reasonCodes.some((r) => r.includes("CONTRADICTORY"))
      ) {
        excludedCount++;
        continue;
      }
      const closeSec = comparable.comparableCloseUtcSec ?? comparable.closeSec;
      if (openUtc > consumerAsOfSec || avail > consumerAsOfSec || closeSec > consumerAsOfSec) {
        excludedCount++;
        continue;
      }
      admitted.push(c);
      continue;
    }

    const open =
      typeof (c as { openTimeUtc?: number | null }).openTimeUtc === "number"
      && Number.isFinite((c as { openTimeUtc?: number }).openTimeUtc)
        ? (c as { openTimeUtc: number }).openTimeUtc
        : c.openTimeSec;
    const avail = parseRevisionAvailableAtSec(c);
    const comparable = resolveComparableClose(c, input.timeframe);
    const closeSec =
      comparable.kind === "AUTHORITATIVE_CLOSE" && comparable.closeSec != null
        ? (comparable.comparableCloseUtcSec ?? comparable.closeSec)
        : typeof c.closeTimeSec === "number" && Number.isFinite(c.closeTimeSec)
          ? c.closeTimeSec
          : null;
    if (open > consumerAsOfSec) {
      excludedCount++;
      continue;
    }
    if (avail != null && avail > consumerAsOfSec) {
      excludedCount++;
      continue;
    }
    if (closeSec != null && closeSec > consumerAsOfSec) {
      excludedCount++;
      continue;
    }
    if (comparable.reasonCodes.some((r) => r.includes("CONTRADICTORY"))) {
      excludedCount++;
      continue;
    }
    admitted.push(c);
  }

  return {
    admitted,
    excludedCount,
    consumerAsOfSec,
    mode,
    consumedSeriesContentIdentity: computeConsumedSeriesContentIdentity(
      admitted.map((c) => ({
        openTimeSec: c.openTimeSec,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      })),
      {
        providerId: input.providerId ?? null,
        providerSymbol: input.providerSymbol ?? null,
        timeframe: input.timeframe,
      },
    ),
  };
}

export function parseConsumerAsOfSec(assessmentTimestamp: string | undefined | null): number | null {
  if (!assessmentTimestamp) return null;
  const ms = Date.parse(assessmentTimestamp);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}
