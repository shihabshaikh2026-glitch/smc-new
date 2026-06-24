import type { NormalizedCandle } from "./candles.ts";
import { detectVisualEvents, type VisualEventResult } from "./visual-events.ts";

export function getRevealedCandles(candles: NormalizedCandle[], revealCount: number) {
  return candles.slice(0, clampRevealCount(revealCount, candles.length));
}

export function analyzeReplayEvents(
  candles: NormalizedCandle[],
  revealCount: number
): VisualEventResult {
  return detectVisualEvents(getRevealedCandles(candles, revealCount), {
    replayModeActive: true
  });
}

export function clampRevealCount(revealCount: number, total: number) {
  if (!Number.isFinite(revealCount)) {
    return 0;
  }

  return Math.max(0, Math.min(total, Math.floor(revealCount)));
}
