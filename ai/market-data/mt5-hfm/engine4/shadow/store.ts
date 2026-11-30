/**
 * Engine 4 — Phase 4B.6 bounded in-process shadow store.
 * Persistence/logging failures must never throw to consumer callers.
 */
import { createHash } from "node:crypto";
import { E4_SHADOW_STORE_CAPACITY } from "../contracts.js";
import type { E4ShadowRecord } from "./types.js";

const records: E4ShadowRecord[] = [];
const dedupeKeys = new Set<string>();

function stableDedupeKey(record: E4ShadowRecord): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        consumerId: record.consumerId,
        qualityId: record.qualityId,
        snapshotHash: record.identity.snapshotHash,
        quoteVersionId: record.identity.quoteVersionId,
        policyDecision: record.policyDecision,
        qualityStatus: record.qualityStatus,
        legacyStatus: record.legacy.status,
        comparisonOutcome: record.comparisonOutcome,
        evaluatedAtMsBucket: Math.floor(record.evaluatedAtMs / 1000),
      }),
    )
    .digest("hex")
    .slice(0, 32);
}

/**
 * Append a shadow record. Never throws. Dedupes near-identical events.
 */
export function recordE4ShadowEvaluation(record: E4ShadowRecord): {
  stored: boolean;
  duplicate: boolean;
  error: string | null;
} {
  try {
    const key = stableDedupeKey(record);
    if (dedupeKeys.has(key)) {
      return { stored: false, duplicate: true, error: null };
    }
    records.push(record);
    dedupeKeys.add(key);
    while (records.length > E4_SHADOW_STORE_CAPACITY) {
      const removed = records.shift();
      if (removed) {
        // Best-effort: allow re-insert of older keys after eviction
        dedupeKeys.delete(stableDedupeKey(removed));
      }
    }
    // Bound dedupe set roughly with store size
    if (dedupeKeys.size > E4_SHADOW_STORE_CAPACITY * 2) {
      dedupeKeys.clear();
      for (const r of records) dedupeKeys.add(stableDedupeKey(r));
    }
    return { stored: true, duplicate: false, error: null };
  } catch (err) {
    return {
      stored: false,
      duplicate: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function listE4ShadowRecords(limit = 50): E4ShadowRecord[] {
  try {
    const n = Math.max(0, Math.min(limit, records.length));
    return records.slice(records.length - n).map((r) => ({ ...r }));
  } catch {
    return [];
  }
}

export function getE4ShadowRecordById(id: string): E4ShadowRecord | null {
  try {
    const found = records.find((r) => r.shadowEvaluationId === id);
    return found ? { ...found } : null;
  } catch {
    return null;
  }
}

export function getE4ShadowStoreStats(): {
  count: number;
  capacity: number;
  consumers: Record<string, number>;
} {
  try {
    const consumers: Record<string, number> = {};
    for (const r of records) {
      consumers[r.consumerId] = (consumers[r.consumerId] ?? 0) + 1;
    }
    return { count: records.length, capacity: E4_SHADOW_STORE_CAPACITY, consumers };
  } catch {
    return { count: 0, capacity: E4_SHADOW_STORE_CAPACITY, consumers: {} };
  }
}

/** Test helper — clears the ring buffer. */
export function __resetE4ShadowStoreForTests(): void {
  records.length = 0;
  dedupeKeys.clear();
}
