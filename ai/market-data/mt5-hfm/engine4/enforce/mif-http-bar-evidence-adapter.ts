/**
 * P09-F022 — shared HTTP analytical evidence adapter.
 *
 * Preserves Engine 3 timestamp provenance through Engine 4 eligibility mapping.
 * Never fabricates openTimeUtc, broker offsets, or trusted normalization status.
 * Passes through only fields already present on the observation.
 */
import type { MifHttpBarEvidence } from "./mif-http-bar-eligibility.js";

/** Minimal observation shape accepted at HTTP/OD gate boundaries. */
export type MifHttpBarEvidenceSource = {
  time?: number | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  close?: number | null;
  isCurrent?: boolean | null;
  closed?: boolean | null;
  isClosed?: boolean | null;
  candleState?: string | null;
  openTimeUtc?: number | null;
  brokerOpenTime?: number | null;
  brokerUtcOffsetSec?: number | null;
  timestampNormalizationStatus?: string | null;
  availableAtUtcSec?: number | null;
  availableAt?: string | number | null;
  receivedAt?: string | number | null;
};

function finiteNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  return null;
}

function optionalString(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

/**
 * Map a single observation to Engine 4 HTTP bar evidence without inventing provenance.
 */
export function toMifHttpBarEvidence(bar: MifHttpBarEvidenceSource | null | undefined): MifHttpBarEvidence {
  const row = (bar ?? {}) as MifHttpBarEvidenceSource;
  const closedExplicit =
    typeof row.closed === "boolean"
      ? row.closed
      : typeof row.isClosed === "boolean"
        ? row.isClosed
        : null;
  return {
    time: finiteNumber(row.time),
    open: finiteNumber(row.open),
    high: finiteNumber(row.high),
    low: finiteNumber(row.low),
    close: finiteNumber(row.close),
    isCurrent: typeof row.isCurrent === "boolean" ? row.isCurrent : null,
    closed: closedExplicit,
    candleState: optionalString(row.candleState),
    openTimeUtc: finiteNumber(row.openTimeUtc),
    brokerOpenTime: finiteNumber(row.brokerOpenTime),
    brokerUtcOffsetSec: finiteNumber(row.brokerUtcOffsetSec),
    timestampNormalizationStatus: optionalString(row.timestampNormalizationStatus),
    availableAtUtcSec: finiteNumber(row.availableAtUtcSec),
    availableAt: row.availableAt ?? null,
    receivedAt: row.receivedAt ?? null,
  };
}

/**
 * Map a series for Engine 4 analytical gates (DTI/MIF HTTP + OD live).
 * Preserves OHLC identity and any trusted Engine 3 provenance already on the bar.
 */
export function historicalBarsAsEvidence(
  bars: ReadonlyArray<MifHttpBarEvidenceSource | null | undefined>,
): MifHttpBarEvidence[] {
  return (bars ?? []).map((b) => toMifHttpBarEvidence(b));
}
