/**
 * Phase 2 Step 2.2 — exact observation revision and consumed-series identity (P02-F001).
 * Timestamp alone is not a revision key. Distinguishes raw-batch / admission / content / lineage.
 */
import { createHash } from "node:crypto";
import { stableSerialize } from "../quality/stable-identity.js";

export const MIF_OBSERVATION_IDENTITY_CONTRACT_ID =
  "kwizera.mif.observation-identity.v1" as const;
/** 1.1.0 — revision key binds availability + timestamp authority (closure remediation). */
export const MIF_OBSERVATION_IDENTITY_CONTRACT_VERSION = "1.1.0" as const;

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
  /** Revision availability (unix sec or ISO). */
  availableAtUtcSec?: number | null;
  availableAt?: number | string | null;
  receivedAt?: number | string | null;
  availabilityStatus?: string | null;
  /** Timestamp authority discriminators. */
  openTimeUtc?: number | null;
  brokerUtcOffsetSec?: number | null;
  timestampNormalizationStatus?: string | null;
  timebase?: string | null;
  providerSymbol?: string | null;
  timeframe?: string | null;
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

function parseAvailableAtToken(row: ObservationOhlcSlice): string {
  if (finite(row.availableAtUtcSec) && row.availableAtUtcSec > 0) {
    return `A:${Math.trunc(row.availableAtUtcSec)}`;
  }
  for (const raw of [row.availableAt, row.receivedAt]) {
    if (finite(raw) && raw > 1_000_000_000_000) return `A:${Math.floor(raw / 1000)}`;
    if (finite(raw) && raw > 0) return `A:${Math.trunc(raw)}`;
    if (typeof raw === "string" && raw.trim()) {
      const ms = Date.parse(raw);
      if (Number.isFinite(ms)) return `A:${Math.floor(ms / 1000)}`;
      return `A:${raw.trim()}`;
    }
  }
  const status = String(row.availabilityStatus || "").trim().toUpperCase();
  if (status) return `S:${status}`;
  return "A:UNKNOWN";
}

function authorityToken(row: ObservationOhlcSlice): string {
  const norm = String(row.timestampNormalizationStatus || "").trim().toUpperCase() || "NONE";
  const offset =
    finite(row.brokerUtcOffsetSec) ? String(Math.trunc(row.brokerUtcOffsetSec)) : "NULL";
  const openUtc = finite(row.openTimeUtc) ? String(Math.trunc(row.openTimeUtc)) : "NULL";
  const timebase = String(row.timebase || "").trim().toUpperCase() || "NONE";
  return [norm, offset, openUtc, timebase].join(",");
}

/**
 * Exact revision key: interval open + OHLC + formation + availability + timestamp authority.
 * Distinguishes otherwise identical OHLC/state with different availability or authority.
 */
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
    parseAvailableAtToken(row),
    authorityToken(row),
  ].join("|");
}

/** Content-only key (analytical OHLC+state) — used only for diagnostics, not admission. */
export function computeObservationContentKey(row: ObservationOhlcSlice): string | null {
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
 * Prefer the exact admitted observation objects (ordered) as the consumed series.
 * When a source series is provided, map each admitted row to the first unused source
 * row with the same full revision identity — never a rejected sibling.
 * Multiplicity is preserved one-to-one with admission.
 */
export function selectExactAdmittedObservations<T extends ObservationOhlcSlice>(
  admitted: readonly T[],
  source?: readonly T[] | null,
): T[] {
  if (!admitted.length) return [];
  if (!source || source.length === 0) return [...admitted];

  const buckets = new Map<string, T[]>();
  for (const row of source) {
    const key = computeObservationRevisionKey(row);
    if (!key) continue;
    const list = buckets.get(key);
    if (list) list.push(row);
    else buckets.set(key, [row]);
  }

  const out: T[] = [];
  for (const adm of admitted) {
    const key = computeObservationRevisionKey(adm);
    if (!key) continue;
    const list = buckets.get(key);
    if (list && list.length > 0) {
      out.push(list.shift()!);
    } else {
      // Admitted object itself is the verified membership proof.
      out.push(adm);
    }
  }
  return out;
}

/**
 * @deprecated Prefer selectExactAdmittedObservations — Set-filter can lose multiplicity
 * and does not return the admitted objects themselves.
 */
export function filterRowsByAdmittedRevisions<T extends ObservationOhlcSlice>(
  rows: readonly T[],
  admitted: readonly ObservationOhlcSlice[],
): T[] {
  return selectExactAdmittedObservations(
    admitted as T[],
    rows,
  );
}

/** Ordered consumed closed-series content digest (canonical analytical OHLC only). */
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
    kind: "consumed-content-v1",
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

/** Admission lineage digest — distinct from content identity. */
export function computeAdmissionLineageIdentity(
  admitted: readonly ObservationOhlcSlice[],
  meta?: {
    providerId?: string | null;
    providerSymbol?: string | null;
    timeframe?: string | null;
    policyVersion?: string | null;
    asOfSec?: number | null;
  },
): string {
  return createHash("sha256")
    .update(
      stableSerialize({
        contractId: MIF_OBSERVATION_IDENTITY_CONTRACT_ID,
        kind: "admission-lineage-v1",
        providerId: meta?.providerId ?? null,
        providerSymbol: String(meta?.providerSymbol || "").trim().toUpperCase() || null,
        timeframe: String(meta?.timeframe || "").trim().toUpperCase() || null,
        policyVersion: meta?.policyVersion ?? null,
        asOfSec: meta?.asOfSec ?? null,
        revisions: admitted.map((r) => computeObservationRevisionKey(r)),
      }),
      "utf8",
    )
    .digest("hex");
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
    availabilityStatus?: string | null;
    evidenceUsableTime?: number | null;
    confirmationCloseTime?: number | null;
    sourceRevision?: string | null;
  }[],
): string {
  return createHash("sha256")
    .update(
      stableSerialize({
        contractId: MIF_OBSERVATION_IDENTITY_CONTRACT_ID,
        kind: "swing-semantic-v2",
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
          availabilityStatus: s.availabilityStatus ?? null,
          evidenceUsableTime: s.evidenceUsableTime ?? null,
          confirmationCloseTime: s.confirmationCloseTime ?? null,
          sourceRevision: s.sourceRevision ?? null,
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

/**
 * Independent semantic membership against caller candles (not graph-only digest).
 * Validates index/time alignment, kind, confirmation bounds, prior refs, availability coherence.
 */
export function verifySwingSemanticsAgainstConsumedCandles(input: {
  swings: readonly {
    swingId: string;
    kind: string;
    price: number;
    status: string;
    openTimeSec: number;
    candleIndex: number;
    confirmedAtIndex?: number | null;
    confirmedAtOpenTimeSec?: number | null;
    priorSwingId?: string | null;
    availabilityStatus?: string | null;
    evidenceUsableTime?: number | null;
    confirmationCloseTime?: number | null;
  }[];
  candles: readonly {
    openTimeSec?: number;
    time?: number;
    high: number;
    low: number;
  }[];
}): { ok: true } | { ok: false; reason: string } {
  const priceCheck = verifySwingPricesAgainstConsumedCandles(input);
  if (!priceCheck.ok) return priceCheck;

  const times: number[] = input.candles.map((c) => {
    if (typeof c.openTimeSec === "number" && Number.isFinite(c.openTimeSec)) return c.openTimeSec;
    if (typeof c.time === "number" && Number.isFinite(c.time)) return c.time;
    return NaN;
  });
  const byId = new Set(input.swings.map((s) => s.swingId));

  for (const s of input.swings) {
    if (s.kind !== "HIGH" && s.kind !== "LOW") {
      return { ok: false, reason: `CANONICAL_GRAPH_INVALID_SWING_KIND:${s.swingId}` };
    }
    if (!Number.isInteger(s.candleIndex) || s.candleIndex < 0 || s.candleIndex >= times.length) {
      return { ok: false, reason: `CANONICAL_GRAPH_PIVOT_INDEX_OOB:${s.swingId}` };
    }
    if (times[s.candleIndex] !== s.openTimeSec) {
      return { ok: false, reason: `CANONICAL_GRAPH_PIVOT_TIME_MISMATCH:${s.swingId}` };
    }
    if (s.status === "CONFIRMED") {
      if (typeof s.confirmedAtIndex !== "number" || s.confirmedAtIndex < s.candleIndex) {
        return { ok: false, reason: `CANONICAL_GRAPH_CONFIRM_INDEX_INVALID:${s.swingId}` };
      }
      if (s.confirmedAtIndex >= times.length) {
        return { ok: false, reason: `CANONICAL_GRAPH_CONFIRM_INDEX_OOB:${s.swingId}` };
      }
      if (
        typeof s.confirmedAtOpenTimeSec === "number"
        && times[s.confirmedAtIndex] !== s.confirmedAtOpenTimeSec
      ) {
        return { ok: false, reason: `CANONICAL_GRAPH_CONFIRM_TIME_MISMATCH:${s.swingId}` };
      }
    }
    if (s.priorSwingId != null && !byId.has(s.priorSwingId)) {
      return { ok: false, reason: `CANONICAL_GRAPH_DANGLING_PRIOR:${s.swingId}` };
    }
    // KNOWN availability requires usable time; nominal-only must not claim KNOWN without usable time.
    if (s.availabilityStatus === "KNOWN" && s.evidenceUsableTime == null) {
      return { ok: false, reason: `CANONICAL_GRAPH_AVAILABILITY_INCOHERENT:${s.swingId}` };
    }
  }
  return { ok: true };
}
