/**
 * Engine 4D — shared quote quality attachment for REST and SSE (parity).
 */
import { adaptEngine1QuoteQuality } from "../adapters/engine1-quote.js";
import { checkE4QualityIdentity } from "../quality-reuse.js";
import type { E4Engine1QuoteLike } from "../adapters/engine1-quote.js";
import type { E4QualityResult } from "../types.js";
import type { E4PolicyWire } from "../enforce/types.js";
import { getReusableE4QuoteQuality, putE4QuoteQualityCache } from "./cache.js";
import { attachE4PolicyWire } from "./attach-policy.js";
import { isE4QualityWireEnabled } from "./flag.js";
import {
  attachmentFailureRest,
  attachmentFailureSse,
  attachmentSuccessRest,
  attachmentSuccessSse,
} from "./serialize.js";
import type { E4QualityAttachmentRest, E4QualityAttachmentSse } from "./types.js";

export const E4_QUOTE_PROP_SOURCE_ID = "hfm-quote-service" as const;

export type E4QuoteLikeForAttach = E4Engine1QuoteLike & {
  symbol?: string | null;
  quoteVersionId?: string | null;
};

function computeQuoteQuality(input: {
  symbol: string;
  quote: E4QuoteLikeForAttach | null | undefined;
  sourceId?: string;
  snapshotId?: string | null;
  snapshotHash?: string | null;
  evaluatedAtMs?: number;
  usableObservation?: boolean | null;
  mt5ProcessUp?: boolean | null;
}): { ok: true; quality: E4QualityResult } | { ok: false; code: string; message: string; paths?: string[] } {
  const symbol = String(input.symbol || input.quote?.symbol || "")
    .trim()
    .toUpperCase();
  const sourceId = String(input.sourceId || E4_QUOTE_PROP_SOURCE_ID).trim();
  if (!symbol) {
    return { ok: false, code: "E4_QUALITY_IDENTITY", message: "symbol required for quote quality" };
  }

  const qvid = input.quote?.quoteVersionId ?? null;
  if (qvid) {
    const cached = getReusableE4QuoteQuality({
      quoteVersionId: qvid,
      symbol,
      sourceId,
      nowMs: input.evaluatedAtMs,
      snapshotHash: input.snapshotHash ?? null,
    });
    if (cached) {
      return { ok: true, quality: cached };
    }
  }

  let adapted;
  try {
    adapted = adaptEngine1QuoteQuality({
      symbol,
      sourceId,
      quote: input.quote ?? null,
      snapshotId: input.snapshotId ?? null,
      snapshotHash: input.snapshotHash ?? null,
      evaluatedAtMs: input.evaluatedAtMs,
      usableObservation: input.usableObservation,
      mt5ProcessUp: input.mt5ProcessUp,
    });
  } catch (err) {
    return {
      ok: false,
      code: "E4_ADAPTER_EXCEPTION",
      message: err instanceof Error ? err.message : "engine1 adapter threw",
    };
  }

  if (!adapted.ok) {
    return {
      ok: false,
      code: "E4_ADAPTER_FAILED",
      message: "engine1 quote adapter failed",
      paths: adapted.errors.map((e) => e.path),
    };
  }

  const quality = adapted.result;
  const expectedQvid = input.quote?.quoteVersionId ?? null;
  if (expectedQvid) {
    const id = checkE4QualityIdentity({
      quality,
      expectedSymbol: symbol,
      expectedSourceId: sourceId,
      expectedDataKind: "quote",
      expectedQuoteVersionId: expectedQvid,
      expectedSnapshotHash: input.snapshotHash ?? null,
    });
    if (!id.reusable) {
      return {
        ok: false,
        code: "E4_QUALITY_IDENTITY_MISMATCH",
        message: id.reasons.join(";") || "quote quality identity mismatch",
        paths: id.reasons,
      };
    }
  }

  if (quality.lineage.quoteVersionId) {
    putE4QuoteQualityCache(quality, input.evaluatedAtMs);
  }
  return { ok: true, quality };
}

function quotePolicyWire(input: {
  quality: E4QualityResult | null;
  symbol: string;
  sourceId: string;
  quoteVersionId: string | null;
  snapshotHash: string | null;
}): E4PolicyWire | null {
  return attachE4PolicyWire({
    quality: input.quality,
    consumer: "market_watch",
    capability: "market_watch_display",
    expectedSymbol: input.symbol,
    expectedSourceId: input.sourceId,
    expectedQuoteVersionId: input.quoteVersionId,
    expectedSnapshotHash: input.snapshotHash,
  });
}

/**
 * Attach Engine 4 quote quality for REST (full findings).
 * When wire kill-switch is off, returns null fields omitted via caller merge helper.
 */
export function attachE4QuoteQualityRest(input: {
  symbol: string;
  quote: E4QuoteLikeForAttach | null | undefined;
  sourceId?: string;
  snapshotId?: string | null;
  snapshotHash?: string | null;
  evaluatedAtMs?: number;
  usableObservation?: boolean | null;
  mt5ProcessUp?: boolean | null;
  wireEnabled?: boolean;
}): E4QualityAttachmentRest | null {
  if (!(input.wireEnabled ?? isE4QualityWireEnabled())) return null;
  const symbol = String(input.symbol || input.quote?.symbol || "").trim().toUpperCase();
  const sourceId = String(input.sourceId || E4_QUOTE_PROP_SOURCE_ID).trim();
  const quoteVersionId = input.quote?.quoteVersionId ?? null;
  const snapshotHash = input.snapshotHash ?? null;
  try {
    const computed = computeQuoteQuality(input);
    if (!computed.ok) {
      return {
        ...attachmentFailureRest(computed.code, computed.message, computed.paths),
        e4Policy: quotePolicyWire({
          quality: null,
          symbol,
          sourceId,
          quoteVersionId,
          snapshotHash,
        }),
      };
    }
    const rest = attachmentSuccessRest(computed.quality);
    return {
      ...rest,
      e4Policy: quotePolicyWire({
        quality: rest.e4Quality ? computed.quality : null,
        symbol,
        sourceId,
        quoteVersionId,
        snapshotHash,
      }),
    };
  } catch (err) {
    return {
      ...attachmentFailureRest(
        "E4_QUALITY_ATTACH_FAILED",
        err instanceof Error ? err.message : "quote quality attach failed",
      ),
      e4Policy: quotePolicyWire({
        quality: null,
        symbol,
        sourceId,
        quoteVersionId,
        snapshotHash,
      }),
    };
  }
}

/** Same computation as REST; SSE gets compact findings summary. */
export function attachE4QuoteQualitySse(input: {
  symbol: string;
  quote: E4QuoteLikeForAttach | null | undefined;
  sourceId?: string;
  snapshotId?: string | null;
  snapshotHash?: string | null;
  evaluatedAtMs?: number;
  usableObservation?: boolean | null;
  mt5ProcessUp?: boolean | null;
  wireEnabled?: boolean;
}): E4QualityAttachmentSse | null {
  if (!(input.wireEnabled ?? isE4QualityWireEnabled())) return null;
  const symbol = String(input.symbol || input.quote?.symbol || "").trim().toUpperCase();
  const sourceId = String(input.sourceId || E4_QUOTE_PROP_SOURCE_ID).trim();
  const quoteVersionId = input.quote?.quoteVersionId ?? null;
  const snapshotHash = input.snapshotHash ?? null;
  try {
    const computed = computeQuoteQuality(input);
    if (!computed.ok) {
      return {
        ...attachmentFailureSse(computed.code, computed.message, computed.paths),
        e4Policy: quotePolicyWire({
          quality: null,
          symbol,
          sourceId,
          quoteVersionId,
          snapshotHash,
        }),
      };
    }
    const sse = attachmentSuccessSse(computed.quality);
    return {
      ...sse,
      e4Policy: quotePolicyWire({
        quality: sse.e4Quality ? computed.quality : null,
        symbol,
        sourceId,
        quoteVersionId,
        snapshotHash,
      }),
    };
  } catch (err) {
    return {
      ...attachmentFailureSse(
        "E4_QUALITY_ATTACH_FAILED",
        err instanceof Error ? err.message : "quote quality attach failed",
      ),
      e4Policy: quotePolicyWire({
        quality: null,
        symbol,
        sourceId,
        quoteVersionId,
        snapshotHash,
      }),
    };
  }
}

/** Merge attachment onto a plain object without mutating legacy keys when wire disabled. */
export function mergeE4QualityAttachment<T extends Record<string, unknown>>(
  row: T,
  attachment: E4QualityAttachmentRest | E4QualityAttachmentSse | null,
): T & Partial<E4QualityAttachmentRest> {
  if (!attachment) return row;
  const merged: T & Partial<E4QualityAttachmentRest> = {
    ...row,
    e4Quality: attachment.e4Quality,
    e4QualityError: attachment.e4QualityError,
  };
  if ("e4Policy" in attachment) {
    merged.e4Policy = attachment.e4Policy ?? null;
  }
  return merged;
}
