/**
 * Phase 2 Step 2.2 — exact observation revision and consumed-series identity (P02-F001).
 * Timestamp alone is not a revision key. Distinguishes raw-batch / admission / content / lineage.
 */
import { createHash } from "node:crypto";
import { stableSerialize } from "../quality/stable-identity.js";

export const MIF_OBSERVATION_IDENTITY_CONTRACT_ID =
  "kwizera.mif.observation-identity.v1" as const;
export const MIF_OBSERVATION_IDENTITY_CONTRACT_VERSION = "1.0.0" as const;

export interface ObservationOhlcSlice {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Formation / revision discriminator when present. */
  candleState?: string | null;
  closed?: boolean | null;
  isCurrent?: boolean | null;
}

function finite(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

function normalizeState(row: ObservationOhlcSlice): string {
  if (row.isCurrent === true || row.closed === false) return "FORMING";
  const state = String(row.candleState || "").trim().toUpperCase();
  if (state) return state;
  if (row.closed === true) return "CLOSED";
  return "UNKNOWN";
}

/** Exact revision key: interval open + OHLC + formation state. */
export function computeObservationRevisionKey(row: ObservationOhlcSlice): string | null {
  if (!finite(row.time) || row.time <= 0) return null;
  if (![row.open, row.high, row.low, row.close].every(finite)) return null;
  return [
    Math.trunc(row.time),
    Number(row.open),
    Number(row.high),
    Number(row.low),
    Number(row.close),
    normalizeState(row),
  ].join("|");
}

export function observationRevisionKeySet(
  rows: readonly ObservationOhlcSlice[],
): Set<string> {
  const out = new Set<string>();
  for (const row of rows) {
    const key = computeObservationRevisionKey(row);
    if (key) out.add(key);
  }
  return out;
}

/**
 * Keep only rows whose exact revision was admitted.
 * Rejected FORMING (or conflicting OHLC) sharing an open time cannot re-enter.
 */
export function filterRowsByAdmittedRevisions<T extends ObservationOhlcSlice>(
  rows: readonly T[],
  admitted: readonly ObservationOhlcSlice[],
): T[] {
  const allowed = observationRevisionKeySet(admitted);
  if (allowed.size === 0) return [];
  return rows.filter((row) => {
    const key = computeObservationRevisionKey(row);
    return key != null && allowed.has(key);
  });
}

/** Ordered consumed closed-series content digest (canonical analytical values). */
export function computeConsumedSeriesContentIdentity(
  rows: readonly {
    openTimeSec: number;
    open: number;
    high: number;
    low: number;
    close: number;
  }[],
  meta?: {
    providerId?: string | null;
    providerSymbol?: string | null;
    timeframe?: string | null;
  },
): string {
  const payload = {
    contractId: MIF_OBSERVATION_IDENTITY_CONTRACT_ID,
    contractVersion: MIF_OBSERVATION_IDENTITY_CONTRACT_VERSION,
    providerId: meta?.providerId ?? null,
    providerSymbol: String(meta?.providerSymbol || "").trim().toUpperCase() || null,
    timeframe: String(meta?.timeframe || "").trim().toUpperCase() || null,
    series: rows.map((r) => ({
      openTimeSec: r.openTimeSec,
      open: r.open,
      high: r.high,
      low: r.low,
      close: r.close,
    })),
  };
  return createHash("sha256").update(stableSerialize(payload), "utf8").digest("hex");
}

export function computeSwingSemanticDigest(
  swings: readonly {
    swingId: string;
    kind: string;
    price: number;
    status: string;
    openTimeSec: number;
    candleIndex: number;
    confirmedAtIndex?: number | null;
    confirmedAtOpenTimeSec?: number | null;
    classification?: string | null;
    priorSwingId?: string | null;
  }[],
): string {
  return createHash("sha256")
    .update(
      stableSerialize({
        contractId: MIF_OBSERVATION_IDENTITY_CONTRACT_ID,
        kind: "swing-semantic-v1",
        swings: swings.map((s) => ({
          swingId: s.swingId,
          kind: s.kind,
          price: s.price,
          status: s.status,
          openTimeSec: s.openTimeSec,
          candleIndex: s.candleIndex,
          confirmedAtIndex: s.confirmedAtIndex ?? null,
          confirmedAtOpenTimeSec: s.confirmedAtOpenTimeSec ?? null,
          classification: s.classification ?? null,
          priorSwingId: s.priorSwingId ?? null,
        })),
      }),
      "utf8",
    )
    .digest("hex");
}

/**
 * Verify each swing price against independent consumed candles (trusted producer boundary).
 * HIGH must match candle.high; LOW must match candle.low at the swing open time / index.
 */
export function verifySwingPricesAgainstConsumedCandles(input: {
  swings: readonly {
    kind: string;
    price: number;
    openTimeSec: number;
    candleIndex: number;
  }[];
  candles: readonly {
    openTimeSec?: number;
    time?: number;
    high: number;
    low: number;
  }[];
  epsilonAbs?: number;
}): { ok: true } | { ok: false; reason: string } {
  const eps = input.epsilonAbs ?? 1e-9;
  const byTime = new Map<number, { high: number; low: number }>();
  for (const c of input.candles) {
    const t =
      typeof c.openTimeSec === "number" && Number.isFinite(c.openTimeSec)
        ? c.openTimeSec
        : typeof c.time === "number" && Number.isFinite(c.time)
          ? c.time
          : null;
    if (t == null) continue;
    byTime.set(t, { high: c.high, low: c.low });
  }
  for (const s of input.swings) {
    let candle = byTime.get(s.openTimeSec) ?? null;
    if (!candle && Number.isInteger(s.candleIndex) && s.candleIndex >= 0) {
      const row = input.candles[s.candleIndex];
      if (row) candle = { high: row.high, low: row.low };
    }
    if (!candle) {
      return { ok: false, reason: `CANONICAL_GRAPH_SWING_CANDLE_MISSING:${s.openTimeSec}` };
    }
    const expected = s.kind === "LOW" ? candle.low : candle.high;
    if (!(Math.abs(expected - s.price) <= eps)) {
      return { ok: false, reason: `CANONICAL_GRAPH_SWING_PRICE_MISMATCH:${s.openTimeSec}` };
    }
  }
  return { ok: true };
}
