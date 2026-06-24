import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NormalizedCandle, Timeframe } from "./candles.ts";
import { mergeNewClosedCandles } from "./live.ts";
import { analyzeReplayEvents } from "./replay.ts";
import {
  confirmSwingAtIndex,
  detectVisualEvents,
  type VisualMarker
} from "./visual-events.ts";

const TEST_SETTINGS = {
  swingLookback: 1,
  sweepAtrBuffer: 0,
  minWickRatio: 0.2,
  atrPeriod: 3,
  displacementBodyAtr: 1.2,
  bodyRatio: 0.65,
  rangeMultiplier: 1.4,
  maxDisplacementAtr: 2.5
};

describe("visual event detection", () => {
  it("detects SSL after a confirmed swing low is swept and reclaimed", () => {
    const result = detectVisualEvents(
      candlesFrom([
        [100, 103, 98, 101],
        [101, 102, 95, 100],
        [100, 104, 99, 103],
        [100, 103, 94, 96]
      ]),
      { settings: TEST_SETTINGS }
    );

    assert.equal(hasMarker(result.markers, "SSL"), true);
  });

  it("detects BSL after a confirmed swing high is swept and rejected", () => {
    const result = detectVisualEvents(
      candlesFrom([
        [100, 102, 98, 99],
        [99, 108, 97, 101],
        [101, 103, 96, 98],
        [103, 109, 100, 104]
      ]),
      { settings: TEST_SETTINGS }
    );

    assert.equal(hasMarker(result.markers, "BSL"), true);
  });

  it("detects BUYERS impulse without creating a BUY entry", () => {
    const result = detectVisualEvents(
      candlesFrom([
        [100, 100.6, 99.8, 100.2],
        [100.2, 100.8, 100, 100.4],
        [100.4, 101, 100.2, 100.6],
        [100.6, 102.4, 100.5, 102.25]
      ]),
      { settings: TEST_SETTINGS }
    );

    assert.equal(hasMarker(result.markers, "BUYERS"), true);
    assert.equal(hasForbiddenTradeEntry(result.markers), false);
  });

  it("detects SELLERS impulse without creating a SELL entry", () => {
    const result = detectVisualEvents(
      candlesFrom([
        [100, 100.4, 99.6, 99.8],
        [99.8, 100, 99.2, 99.6],
        [99.6, 99.8, 99, 99.4],
        [99.4, 99.5, 97.6, 97.75]
      ]),
      { settings: TEST_SETTINGS }
    );

    assert.equal(hasMarker(result.markers, "SELLERS"), true);
    assert.equal(hasForbiddenTradeEntry(result.markers), false);
  });

  it("detects momentum burst from three progressing candles", () => {
    const result = detectVisualEvents(
      candlesFrom([
        [100, 100.4, 99.8, 100.2],
        [100.2, 100.8, 100, 100.6],
        [100.6, 101.5, 100.5, 101.3],
        [101.3, 102.2, 101.2, 102],
        [102, 102.9, 101.9, 102.7]
      ]),
      {
        settings: {
          ...TEST_SETTINGS,
          momentumAtrMultiplier: 1.2
        }
      }
    );

    assert.equal(hasMarker(result.markers, "MOMENTUM"), true);
  });

  it("confirms swings only after the confirmation candle is available", () => {
    const candles = candlesFrom([
      [100, 101, 99, 100],
      [100, 102, 98, 101],
      [101, 106, 100, 105],
      [105, 104, 101, 102],
      [102, 103, 100, 101]
    ]);

    assert.equal(confirmSwingAtIndex(candles, 3, 2), null);
    assert.deepEqual(confirmSwingAtIndex(candles, 4, 2), {
      type: "high",
      timestamp: candles[2].timestamp,
      time: candles[2].time,
      level: 106,
      pivotIndex: 2,
      confirmationIndex: 4
    });
  });

  it("replay analysis does not use future candles", () => {
    const candles = candlesFrom([
      [100, 103, 98, 101],
      [101, 102, 95, 100],
      [100, 104, 99, 103],
      [100, 103, 94, 96]
    ]);

    const early = analyzeReplayEvents(candles, 3);
    const full = detectVisualEvents(candles, { settings: TEST_SETTINGS, replayModeActive: true });

    assert.equal(hasMarker(early.markers, "SSL"), false);
    assert.equal(hasMarker(full.markers, "SSL"), true);
  });

  it("big displacement candle creates visual pressure markers only", () => {
    const result = detectVisualEvents(
      candlesFrom([
        [100, 100.6, 99.8, 100.2],
        [100.2, 100.8, 100, 100.4],
        [100.4, 101, 100.2, 100.6],
        [100.6, 102.4, 100.5, 102.25]
      ]),
      { settings: TEST_SETTINGS }
    );

    assert.equal(result.markers.some((marker) => marker.type === "BUYERS"), true);
    assert.equal(hasForbiddenTradeEntry(result.markers), false);
  });
});

describe("live refresh merge", () => {
  it("appends only new closed candles", () => {
    const existing = makeCandles("2026-01-01T00:00:00.000Z", 2, "1m");
    const fetched = makeCandles("2026-01-01T00:01:00.000Z", 3, "1m");
    const result = mergeNewClosedCandles(
      existing,
      fetched,
      "1m",
      new Date("2026-01-01T00:03:30.000Z")
    );

    assert.equal(result.newCandlesAdded, 1);
    assert.equal(result.candles.length, 3);
    assert.equal(result.candles.at(-1)?.time, "2026-01-01T00:02:00.000Z");
  });

  it("ignores duplicate live candles", () => {
    const existing = makeCandles("2026-01-01T00:00:00.000Z", 3, "1m");
    const fetched = makeCandles("2026-01-01T00:01:00.000Z", 2, "1m");
    const result = mergeNewClosedCandles(
      existing,
      fetched,
      "1m",
      new Date("2026-01-01T00:05:00.000Z")
    );

    assert.equal(result.newCandlesAdded, 0);
    assert.equal(result.duplicateCandlesIgnored, 2);
    assert.equal(result.candles.length, 3);
  });
});

function hasMarker(markers: VisualMarker[], type: string) {
  return markers.some((marker) => marker.type === type);
}

function hasForbiddenTradeEntry(markers: VisualMarker[]) {
  return markers.some((marker) => ["BUY", "SELL"].includes(marker.type as string));
}

function candlesFrom(values: Array<[number, number, number, number]>): NormalizedCandle[] {
  const start = Date.parse("2026-01-01T00:00:00.000Z");

  return values.map(([open, high, low, close], index) => {
    const timestamp = start + index * 60_000;

    return {
      time: new Date(timestamp).toISOString(),
      timestamp,
      open,
      high,
      low,
      close,
      volume: 1,
      closeTime: new Date(timestamp + 60_000).toISOString(),
      timeframe: "1m"
    };
  });
}

function makeCandles(startIso: string, count: number, timeframe: Timeframe): NormalizedCandle[] {
  const timeframeMs = timeframe === "1m" ? 60_000 : timeframe === "5m" ? 300_000 : timeframe === "15m" ? 900_000 : 3_600_000;
  const start = Date.parse(startIso);

  return Array.from({ length: count }, (_, index) => {
    const timestamp = start + index * timeframeMs;

    return {
      time: new Date(timestamp).toISOString(),
      timestamp,
      open: 100 + index,
      high: 101 + index,
      low: 99 + index,
      close: 100.5 + index,
      volume: 1,
      closeTime: new Date(timestamp + timeframeMs).toISOString(),
      timeframe
    };
  });
}
