/**
 * HFM historical windows.
 * The running Expert caps one CopyRates request at 300 bars.
 * Older bars are loaded with startPos. They are never invented.
 */
export const HFM_HISTORY_PAGE_BARS = 300;
export const HFM_HISTORY_MAX_BARS = 1500;

/** Existing bars win on a shared timestamp so a live tip is not rewound. */
export function mergeOlderBars<T extends { time: number }>(existing: T[], older: T[]): T[] {
  const map = new Map<number, T>();
  for (const bar of older) map.set(bar.time, bar);
  for (const bar of existing) map.set(bar.time, bar);
  return [...map.values()].sort((a, b) => a.time - b.time);
}

/** Next CopyRates startPos is the count already returned by the broker, not the merged length. */
export function nextBrokerStartPos(loadedBrokerBars: number): number {
  if (!Number.isFinite(loadedBrokerBars) || loadedBrokerBars <= 0) return 0;
  return Math.trunc(loadedBrokerBars);
}

export function canLoadOlderHistory(
  loadedBrokerBars: number,
  brokerHasMore: boolean,
  maxBars = HFM_HISTORY_MAX_BARS,
): boolean {
  return brokerHasMore && loadedBrokerBars > 0 && loadedBrokerBars < maxBars;
}

export function historyWindowCapped(
  loadedBrokerBars: number,
  brokerHasMore: boolean,
  maxBars = HFM_HISTORY_MAX_BARS,
): boolean {
  return brokerHasMore && loadedBrokerBars >= maxBars;
}

export function shiftLogicalRange(
  range: { from: number; to: number } | null,
  previousLength: number,
  nextLength: number,
): { from: number; to: number } | null {
  if (!range) return null;
  const added = nextLength - previousLength;
  if (added <= 0) return range;
  return { from: range.from + added, to: range.to + added };
}
