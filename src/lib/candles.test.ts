import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  aggregateCandles,
  filterClosedCandles,
  normalizeFinageCandles,
  type NormalizedCandle,
  type Timeframe
} from "./candles.ts";

describe("normalizeFinageCandles", () => {
  it("normalizes Finage-style candle rows", () => {
    const result = normalizeFinageCandles(
      {
        results: [
          {
            t: "2026-01-01T00:00:00.000Z",
            o: "2050.1",
            h: "2051.5",
            l: "2049.9",
            c: "2051.1",
            v: "22"
          }
        ]
      },
      "1m"
    );

    assert.equal(result.audit.rawCandlesReceived, 1);
    assert.equal(result.audit.normalizedCandles, 1);
    assert.deepEqual(pickCandleFields(result.candles[0]), {
      time: "2026-01-01T00:00:00.000Z",
      timestamp: 1767225600000,
      open: 2050.1,
      high: 2051.5,
      low: 2049.9,
      close: 2051.1,
      volume: 22,
      closeTime: "2026-01-01T00:01:00.000Z",
      timeframe: "1m"
    });
  });

  it("removes duplicate timestamps", () => {
    const result = normalizeFinageCandles(
      [
        raw("2026-01-01T00:00:00.000Z"),
        raw("2026-01-01T00:00:00.000Z"),
        raw("2026-01-01T00:01:00.000Z")
      ],
      "1m"
    );

    assert.equal(result.audit.duplicateCandlesRemoved, 1);
    assert.equal(result.candles.length, 2);
  });

  it("removes missing and invalid OHLC candles", () => {
    const result = normalizeFinageCandles(
      [
        { t: "2026-01-01T00:00:00.000Z", o: 1, h: 2, l: 0.5 },
        { t: "2026-01-01T00:01:00.000Z", o: 2, h: 1, l: 1.5, c: 2.5 },
        raw("2026-01-01T00:02:00.000Z")
      ],
      "1m"
    );

    assert.equal(result.audit.invalidCandlesRemoved, 2);
    assert.equal(result.candles.length, 1);
  });
});

describe("filterClosedCandles", () => {
  it("removes currently forming candles", () => {
    const candles = makeCandles("2026-01-01T00:00:00.000Z", 3, "1m");
    const result = filterClosedCandles(candles, "1m", new Date("2026-01-01T00:02:30.000Z"));

    assert.deepEqual(result.candles.map((candle) => candle.time), [
      "2026-01-01T00:00:00.000Z",
      "2026-01-01T00:01:00.000Z"
    ]);
    assert.equal(result.incompleteCandlesRemoved, 1);
  });
});

describe("aggregateCandles", () => {
  it("aggregates 1m candles into 5m candles", () => {
    const result = aggregateCandles(makeCandles("2026-01-01T00:00:00.000Z", 10, "1m"), "5m");

    assert.equal(result.length, 2);
    assert.deepEqual(pickCandleFields(result[0]), {
      time: "2026-01-01T00:00:00.000Z",
      timestamp: 1767225600000,
      closeTime: "2026-01-01T00:05:00.000Z",
      open: 100,
      high: 105,
      low: 99,
      close: 104.5,
      volume: 5,
      timeframe: "5m"
    });
  });

  it("aggregates 1m candles into 15m candles", () => {
    const result = aggregateCandles(makeCandles("2026-01-01T00:00:00.000Z", 30, "1m"), "15m");

    assert.equal(result.length, 2);
    assert.equal(result[1].time, "2026-01-01T00:15:00.000Z");
    assert.equal(result[1].closeTime, "2026-01-01T00:30:00.000Z");
  });

  it("aggregates 5m candles into 15m candles", () => {
    const result = aggregateCandles(makeCandles("2026-01-01T00:00:00.000Z", 6, "5m"), "15m");

    assert.equal(result.length, 2);
    assert.equal(result[0].time, "2026-01-01T00:00:00.000Z");
    assert.equal(result[1].time, "2026-01-01T00:15:00.000Z");
  });

  it("aggregates 5m candles into 1h candles", () => {
    const result = aggregateCandles(makeCandles("2026-01-01T00:00:00.000Z", 24, "5m"), "60m");

    assert.equal(result.length, 2);
    assert.equal(result[0].closeTime, "2026-01-01T01:00:00.000Z");
    assert.equal(result[1].closeTime, "2026-01-01T02:00:00.000Z");
  });

  it("aligns aggregation buckets to timeframe boundaries", () => {
    const result = aggregateCandles(makeCandles("2026-01-01T00:01:00.000Z", 19, "1m"), "5m");

    assert.deepEqual(result.map((candle) => candle.time), [
      "2026-01-01T00:05:00.000Z",
      "2026-01-01T00:10:00.000Z",
      "2026-01-01T00:15:00.000Z"
    ]);
    assert.equal(result.every((candle) => candle.timestamp % (5 * 60_000) === 0), true);
  });

  it("removes incomplete aggregate candles", () => {
    const result = aggregateCandles(makeCandles("2026-01-01T00:00:00.000Z", 7, "1m"), "5m");

    assert.equal(result.length, 1);
    assert.equal(result[0].time, "2026-01-01T00:00:00.000Z");
  });
});

function raw(time: string) {
  return {
    t: time,
    o: 100,
    h: 101,
    l: 99,
    c: 100.5,
    v: 1
  };
}

function pickCandleFields(candle: NormalizedCandle) {
  return {
    time: candle.time,
    timestamp: candle.timestamp,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: candle.volume,
    closeTime: candle.closeTime,
    timeframe: candle.timeframe
  };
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
