import type { NormalizedCandle } from "./candles.ts";
import { filterClosedCandles } from "./candles.ts";

export type LiveMergeResult = {
  candles: NormalizedCandle[];
  newCandlesAdded: number;
  duplicateCandlesIgnored: number;
};

export function mergeNewClosedCandles(
  existingCandles: NormalizedCandle[],
  fetchedCandles: NormalizedCandle[],
  timeframe: string,
  now: Date = new Date()
): LiveMergeResult {
  const closed = filterClosedCandles(fetchedCandles, timeframe, now).candles;
  const byTimestamp = new Map<number, NormalizedCandle>();

  for (const candle of existingCandles) {
    byTimestamp.set(candle.timestamp, candle);
  }

  let newCandlesAdded = 0;
  let duplicateCandlesIgnored = 0;

  for (const candle of closed) {
    if (byTimestamp.has(candle.timestamp)) {
      duplicateCandlesIgnored += 1;
      continue;
    }

    byTimestamp.set(candle.timestamp, candle);
    newCandlesAdded += 1;
  }

  return {
    candles: [...byTimestamp.values()].sort((a, b) => a.timestamp - b.timestamp),
    newCandlesAdded,
    duplicateCandlesIgnored
  };
}
