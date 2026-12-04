/**
 * HFM MIF causal BOS/CHoCH detection — market-structure-causal-v1.
 *
 * Used ONLY by assessMifMarketStructure. Does not replace legacy detectStructureEvents.
 *
 * At each closed event boundary i:
 * - Admit CONFIRMED swings with confirmedAtIndex <= i
 * - Classify / trend from knowable swings only (no future information)
 * - Levels require pivotIndex < i (pivot cannot break itself)
 * - Same-index rule: confirmedAtIndex <= i may supply the level for a break on i
 * - Price / wick / buffer / dedup rules match legacy events.ts
 */

import { classifyConfirmedSwings, resolveTrendState } from "./classify.js";
import type {
  StructureCandle,
  StructureEvent,
  StructureEventDirection,
  StructureEventType,
  StructureRuleParams,
  StructureSwing,
  TrendState,
} from "./types.js";
import { isStructureCandleClosed, priceScale } from "./validate.js";

/** Causal rule identity for HFM MIF market-structure assessments. */
export const CAUSAL_STRUCTURE_RULE_ID = "market-structure-causal-v1" as const;

export interface CausalSwingConfirmDecision {
  kind: "swing_confirm";
  swingId: string;
  pivotIndex: number;
  confirmedAtIndex: number;
  swingKind: StructureSwing["kind"];
  price: number;
  time: number;
}

export interface CausalEventDecision {
  kind: "event";
  eventKey: string;
  type: StructureEventType;
  direction: StructureEventDirection;
  status: StructureEvent["status"];
  eventIndex: number;
  breakCandleTime: number;
  levelSwingId: string;
  levelSwingPivotIndex: number;
  levelSwingConfirmedAtIndex: number;
  trendStateAtEvent: TrendState;
  level: number;
  levelTime: number;
}

export interface CausalStructureEventsResult {
  events: StructureEvent[];
  /** Internal causal event decisions (pre-publication order: scan ascending). */
  eventDecisions: CausalEventDecision[];
  /** Swing confirmation decisions derived from input swings (stable). */
  swingConfirmDecisions: CausalSwingConfirmDecision[];
  causalRuleId: typeof CAUSAL_STRUCTURE_RULE_ID;
}

function eventKey(
  type: StructureEventType,
  direction: StructureEventDirection,
  levelTime: number,
  breakCandleTime: number,
): string {
  return `${type}:${direction}:${levelTime}:${breakCandleTime}`;
}

function beyondLevel(
  price: number,
  level: number,
  direction: "ABOVE" | "BELOW",
  bufferRel: number,
): boolean {
  const buffer = bufferRel * priceScale(level);
  if (direction === "ABOVE") return price > level + buffer;
  return price < level - buffer;
}

function confirmedAtOf(swing: StructureSwing): number | null {
  if (swing.status !== "CONFIRMED") return null;
  if (typeof swing.confirmedAtIndex === "number" && Number.isFinite(swing.confirmedAtIndex)) {
    return swing.confirmedAtIndex;
  }
  return null;
}

function buildSwingConfirmDecisions(swings: StructureSwing[]): CausalSwingConfirmDecision[] {
  const out: CausalSwingConfirmDecision[] = [];
  for (const s of swings) {
    const at = confirmedAtOf(s);
    if (at == null) continue;
    out.push({
      kind: "swing_confirm",
      swingId: s.id,
      pivotIndex: s.index,
      confirmedAtIndex: at,
      swingKind: s.kind,
      price: s.price,
      time: s.time,
    });
  }
  out.sort((a, b) => {
    if (a.confirmedAtIndex !== b.confirmedAtIndex) return a.confirmedAtIndex - b.confirmedAtIndex;
    if (a.pivotIndex !== b.pivotIndex) return a.pivotIndex - b.pivotIndex;
    return a.swingKind.localeCompare(b.swingKind);
  });
  return out;
}

/**
 * Causal structure-event scan for HFM MIF.
 * Does not accept a terminal trendState — trend is reconstructed per boundary.
 */
export function detectStructureEventsCausal(
  candles: StructureCandle[],
  closedCount: number,
  swings: StructureSwing[],
  params: StructureRuleParams,
  includeForming: boolean = false,
): CausalStructureEventsResult {
  const swingConfirmDecisions = buildSwingConfirmDecisions(swings);
  const confirmedOrdered = swings
    .filter((s) => confirmedAtOf(s) != null)
    .sort((a, b) => {
      const ca = confirmedAtOf(a)!;
      const cb = confirmedAtOf(b)!;
      if (ca !== cb) return ca - cb;
      if (a.index !== b.index) return a.index - b.index;
      return a.kind.localeCompare(b.kind);
    });

  if (confirmedOrdered.length === 0 || closedCount <= 0) {
    return {
      events: [],
      eventDecisions: [],
      swingConfirmDecisions,
      causalRuleId: CAUSAL_STRUCTURE_RULE_ID,
    };
  }

  const scanStart = Math.max(0, closedCount - params.scanBars);
  const lastScan = includeForming && closedCount < candles.length
    ? candles.length - 1
    : closedCount - 1;

  const seen = new Set<string>();
  const events: StructureEvent[] = [];
  const eventDecisions: CausalEventDecision[] = [];

  let admitPtr = 0;
  const knowable: StructureSwing[] = [];

  const tryEmitCausal = (
    partial: {
      type: StructureEventType;
      direction: StructureEventDirection;
      status: StructureEvent["status"];
      level: number;
      levelTime: number;
      levelSwingId: string;
      breakCandleTime: number;
      breakCandleIndex: number;
      evidence: string[];
      trendStateAtEvent: TrendState;
      levelSwingPivotIndex: number;
      levelSwingConfirmedAtIndex: number;
    },
  ): void => {
    const key = eventKey(
      partial.type,
      partial.direction,
      partial.levelTime,
      partial.breakCandleTime,
    );
    if (seen.has(key)) return;
    seen.add(key);
    const evt: StructureEvent = {
      ...partial,
      id: `evt-${key}`,
      eventKey: key,
      causalRuleId: CAUSAL_STRUCTURE_RULE_ID,
    };
    events.push(evt);
    eventDecisions.push({
      kind: "event",
      eventKey: key,
      type: partial.type,
      direction: partial.direction,
      status: partial.status,
      eventIndex: partial.breakCandleIndex,
      breakCandleTime: partial.breakCandleTime,
      levelSwingId: partial.levelSwingId,
      levelSwingPivotIndex: partial.levelSwingPivotIndex,
      levelSwingConfirmedAtIndex: partial.levelSwingConfirmedAtIndex,
      trendStateAtEvent: partial.trendStateAtEvent,
      level: partial.level,
      levelTime: partial.levelTime,
    });
  };

  const evaluateBreaks = (
    i: number,
    candle: StructureCandle,
    isClosed: boolean,
    isForming: boolean,
    trendState: TrendState,
    lastHigh: StructureSwing | null,
    lastLow: StructureSwing | null,
  ): void => {
    if (trendState !== "BULLISH" && trendState !== "BEARISH") return;

    const emitSide = (
      type: StructureEventType,
      direction: StructureEventDirection,
      levelSwing: StructureSwing,
      closeBreak: boolean,
      wickBreak: boolean,
      closeEvidence: string,
      wickEvidence: string,
    ): void => {
      const levelConfirm = confirmedAtOf(levelSwing);
      if (levelConfirm == null) return;
      // Same-index: confirmedAtIndex <= i; pivot cannot be break candle.
      if (levelConfirm > i || levelSwing.index >= i) return;

      if (params.requireCloseBeyond) {
        if (closeBreak && isClosed) {
          tryEmitCausal({
            type,
            direction,
            status: "CONFIRMED",
            level: levelSwing.price,
            levelTime: levelSwing.time,
            levelSwingId: levelSwing.id,
            breakCandleTime: candle.time,
            breakCandleIndex: i,
            evidence: [
              closeEvidence,
              `causalTrend=${trendState}`,
              `levelConfirmedAt=${levelConfirm}`,
              `causalRule=${CAUSAL_STRUCTURE_RULE_ID}`,
            ],
            trendStateAtEvent: trendState,
            levelSwingPivotIndex: levelSwing.index,
            levelSwingConfirmedAtIndex: levelConfirm,
          });
        } else if (wickBreak && !closeBreak) {
          tryEmitCausal({
            type,
            direction,
            status: "CANDIDATE",
            level: levelSwing.price,
            levelTime: levelSwing.time,
            levelSwingId: levelSwing.id,
            breakCandleTime: candle.time,
            breakCandleIndex: i,
            evidence: [wickEvidence, `causalTrend=${trendState}`],
            trendStateAtEvent: trendState,
            levelSwingPivotIndex: levelSwing.index,
            levelSwingConfirmedAtIndex: levelConfirm,
          });
        } else if (closeBreak && isForming) {
          tryEmitCausal({
            type,
            direction,
            status: "CANDIDATE",
            level: levelSwing.price,
            levelTime: levelSwing.time,
            levelSwingId: levelSwing.id,
            breakCandleTime: candle.time,
            breakCandleIndex: i,
            evidence: [`${type} ${direction} CANDIDATE on forming candle`, `causalTrend=${trendState}`],
            trendStateAtEvent: trendState,
            levelSwingPivotIndex: levelSwing.index,
            levelSwingConfirmedAtIndex: levelConfirm,
          });
        }
      } else if (wickBreak || closeBreak) {
        tryEmitCausal({
          type,
          direction,
          status: isClosed && closeBreak ? "CONFIRMED" : "CANDIDATE",
          level: levelSwing.price,
          levelTime: levelSwing.time,
          levelSwingId: levelSwing.id,
          breakCandleTime: candle.time,
          breakCandleIndex: i,
          evidence: [`${type} ${direction} break vs ${levelSwing.price}`, `causalTrend=${trendState}`],
          trendStateAtEvent: trendState,
          levelSwingPivotIndex: levelSwing.index,
          levelSwingConfirmedAtIndex: levelConfirm,
        });
      }
    };

    if (trendState === "BULLISH") {
      if (lastHigh) {
        const closeBreak = beyondLevel(candle.close, lastHigh.price, "ABOVE", params.bosBufferRel);
        const wickBreak = beyondLevel(candle.high, lastHigh.price, "ABOVE", params.bosBufferRel);
        emitSide(
          "BOS",
          "BULLISH",
          lastHigh,
          closeBreak,
          wickBreak,
          `BOS bullish: close ${candle.close} > swing high ${lastHigh.price}`,
          `BOS bullish CANDIDATE: wick high ${candle.high} > level ${lastHigh.price} but close ${candle.close} did not confirm`,
        );
      }
      if (lastLow) {
        const closeBreak = beyondLevel(candle.close, lastLow.price, "BELOW", params.bosBufferRel);
        const wickBreak = beyondLevel(candle.low, lastLow.price, "BELOW", params.bosBufferRel);
        emitSide(
          "CHOCH",
          "BEARISH",
          lastLow,
          closeBreak,
          wickBreak,
          `CHoCH bearish: close ${candle.close} < swing low ${lastLow.price}`,
          `CHoCH bearish CANDIDATE: wick low ${candle.low} < ${lastLow.price} without close confirm`,
        );
      }
    } else {
      if (lastLow) {
        const closeBreak = beyondLevel(candle.close, lastLow.price, "BELOW", params.bosBufferRel);
        const wickBreak = beyondLevel(candle.low, lastLow.price, "BELOW", params.bosBufferRel);
        emitSide(
          "BOS",
          "BEARISH",
          lastLow,
          closeBreak,
          wickBreak,
          `BOS bearish: close ${candle.close} < swing low ${lastLow.price}`,
          `BOS bearish CANDIDATE: wick without close confirm`,
        );
      }
      if (lastHigh) {
        const closeBreak = beyondLevel(candle.close, lastHigh.price, "ABOVE", params.bosBufferRel);
        const wickBreak = beyondLevel(candle.high, lastHigh.price, "ABOVE", params.bosBufferRel);
        emitSide(
          "CHOCH",
          "BULLISH",
          lastHigh,
          closeBreak,
          wickBreak,
          `CHoCH bullish: close ${candle.close} > swing high ${lastHigh.price}`,
          `CHoCH bullish CANDIDATE: wick without close confirm`,
        );
      }
    }
  };

  for (let i = scanStart; i <= lastScan; i += 1) {
    const candle = candles[i]!;
    const isClosed = i < closedCount && isStructureCandleClosed(candle);
    const isForming = !isClosed;

    while (admitPtr < confirmedOrdered.length) {
      const next = confirmedOrdered[admitPtr]!;
      const at = confirmedAtOf(next)!;
      if (at > i) break;
      knowable.push(next);
      admitPtr += 1;
    }

    const classifications = classifyConfirmedSwings(knowable, params);
    const trendState = resolveTrendState(knowable.length, classifications, params);

    let lastHigh: StructureSwing | null = null;
    let lastLow: StructureSwing | null = null;
    for (const swing of knowable) {
      if (swing.index >= i) continue; // pivotIndex < eventIndex
      if (swing.kind === "HIGH") lastHigh = swing;
      else lastLow = swing;
    }

    evaluateBreaks(i, candle, isClosed, isForming, trendState, lastHigh, lastLow);
  }

  // MS-007 occurrence ledger: newest-first publication; truncate at maxEvents only.
  // Distinct occurrence keys are retained until the tip retention cap — never
  // deleted because a later break "supersedes" them. eventDecisions remains the
  // full ascending causal log for prefix-invariance tests.
  events.sort((a, b) => {
    if (a.breakCandleTime !== b.breakCandleTime) return b.breakCandleTime - a.breakCandleTime;
    return a.eventKey.localeCompare(b.eventKey);
  });
  const published = events.slice(0, params.maxEvents);

  return {
    events: published,
    eventDecisions,
    swingConfirmDecisions,
    causalRuleId: CAUSAL_STRUCTURE_RULE_ID,
  };
}

/**
 * Tip-relative publication of event decisions (newest maxEvents with eventIndex in scan window).
 * Used by prefix-invariance tests so different tips compare fairly.
 */
export function publishCausalEventDecisions(
  decisions: readonly CausalEventDecision[],
  tipIndex: number,
  params: Pick<StructureRuleParams, "maxEvents" | "scanBars">,
): CausalEventDecision[] {
  const scanStart = Math.max(0, tipIndex + 1 - params.scanBars);
  const inWindow = decisions.filter(
    (d) => d.eventIndex >= scanStart && d.eventIndex <= tipIndex,
  );
  const newestFirst = [...inWindow].sort((a, b) => {
    if (a.breakCandleTime !== b.breakCandleTime) return b.breakCandleTime - a.breakCandleTime;
    return a.eventKey.localeCompare(b.eventKey);
  });
  return newestFirst.slice(0, params.maxEvents);
}

/**
 * Tip-relative publication of swing confirm decisions (last maxSwings by confirm/pivot order).
 */
export function publishCausalSwingConfirms(
  decisions: readonly CausalSwingConfirmDecision[],
  tipIndex: number,
  maxSwings: number,
): CausalSwingConfirmDecision[] {
  const knowable = decisions.filter((d) => d.confirmedAtIndex <= tipIndex);
  if (knowable.length <= maxSwings) return knowable;
  return knowable.slice(knowable.length - maxSwings);
}
