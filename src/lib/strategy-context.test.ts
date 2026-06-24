import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NormalizedCandle, Timeframe } from "./candles.ts";
import { mergeNewClosedCandles } from "./live.ts";
import {
  analyzeVolatility,
  buildStrategyContext,
  calculatePremiumDiscount,
  classifyMarketRegime,
  detectHtfBias,
  detectItfSetup,
  detectSessionContext,
  detectSupportResistanceLevels
} from "./strategy-context.ts";

describe("strategy context", () => {
  it("detects HTF bullish bias", () => {
    const result = detectHtfBias(trendCandles("up", 24, "15m"), "15m");

    assert.equal(result.bias, "BULLISH");
    assert.equal(result.score > 0, true);
  });

  it("detects HTF bearish bias", () => {
    const result = detectHtfBias(trendCandles("down", 24, "15m"), "15m");

    assert.equal(result.bias, "BEARISH");
    assert.equal(result.score > 0, true);
  });

  it("returns weak context when HTF data is insufficient", () => {
    const result = detectHtfBias(trendCandles("up", 3, "15m"), "15m");

    assert.equal(result.bias, "WEAK_CONTEXT");
    assert.equal(result.enoughData, false);
    assert.equal(result.reasons.some((reason) => reason.includes("weak context")), true);
  });

  it("detects ITF bullish setup context", () => {
    const result = detectItfSetup(
      candlesFrom([
        [100, 100.6, 99.8, 100.2],
        [100.2, 100.8, 100, 100.4],
        [100.4, 101, 100.2, 100.6],
        [100.6, 101.1, 100.4, 100.9],
        [100.9, 101.4, 100.7, 101.2],
        [101.2, 101.8, 101, 101.5],
        [101.5, 102.1, 101.3, 101.8],
        [101.8, 104, 101.7, 103.8]
      ]),
      "5m",
      "BULLISH"
    );

    assert.equal(result.setupDirection, "BULLISH_SETUP");
  });

  it("detects ITF bearish setup context", () => {
    const result = detectItfSetup(
      candlesFrom([
        [100, 100.2, 99.5, 99.8],
        [99.8, 100, 99.1, 99.5],
        [99.5, 99.7, 98.8, 99.2],
        [99.2, 99.4, 98.6, 98.9],
        [98.9, 99.1, 98.2, 98.6],
        [98.6, 98.8, 97.9, 98.3],
        [98.3, 98.4, 97.6, 98],
        [98, 98.1, 95.8, 96]
      ]),
      "5m",
      "BEARISH"
    );

    assert.equal(result.setupDirection, "BEARISH_SETUP");
  });

  it("calculates premium and discount location", () => {
    const discount = calculatePremiumDiscount(candlesFrom([
      [100, 110, 99, 108],
      [108, 112, 104, 106],
      [106, 109, 95, 97],
      [97, 101, 94, 96],
      [96, 100, 93, 95],
      [95, 99, 92, 94],
      [94, 98, 91, 93],
      [93, 97, 90, 92]
    ]));

    assert.equal(discount.zone, "DISCOUNT");
    assert.equal(discount.equilibrium !== null, true);
  });

  it("detects support and resistance levels", () => {
    const levels = detectSupportResistanceLevels(
      candlesFrom([
        [100, 101, 99, 100],
        [100, 102, 98, 101],
        [101, 106, 100, 105],
        [105, 104, 101, 102],
        [102, 103, 100, 101],
        [101, 102, 97, 98],
        [98, 100, 96, 99],
        [99, 101, 97, 100]
      ]),
      "15m"
    );

    assert.equal(levels.some((level) => level.type === "SWING_HIGH"), true);
  });

  it("classifies market regime", () => {
    const result = classifyMarketRegime(trendCandles("up", 30, "1m"));

    assert.equal(
      ["TRENDING_BULLISH", "HIGH_VOLATILITY"].includes(result.regime),
      true
    );
  });

  it("classifies volatility ratio", () => {
    const calmThenLarge = candlesFrom([
      [100, 100.3, 99.9, 100.1],
      [100.1, 100.4, 100, 100.2],
      [100.2, 100.5, 100.1, 100.3],
      [100.3, 100.6, 100.2, 100.4],
      [100.4, 100.7, 100.3, 100.5],
      [100.5, 100.8, 100.4, 100.6],
      [100.6, 101, 100.5, 100.8],
      [100.8, 104, 100.7, 103.7]
    ]);
    const result = analyzeVolatility(calmThenLarge, calmThenLarge);

    assert.equal(["HIGH", "EXTREME"].includes(result.status), true);
  });

  it("detects active trading session", () => {
    const candles = makeCandles("2026-01-01T13:00:00.000Z", 5, "1m");
    const result = detectSessionContext(candles.at(-1)!, candles);

    assert.equal(result.activeSession, "London/New York overlap");
    assert.equal(result.preferredForXauusd, true);
  });

  it("replay context uses only revealed candles", () => {
    const candles = trendCandles("up", 40, "1m");
    const early = buildStrategyContext(candles.slice(0, 14), "1m");
    const full = buildStrategyContext(candles, "1m");

    assert.equal(early.htf.bias, "WEAK_CONTEXT");
    assert.equal(full.htf.latestClosedCandleTime !== early.htf.latestClosedCandleTime, true);
  });

  it("live context ignores incomplete candles", () => {
    const existing = makeCandles("2026-01-01T00:00:00.000Z", 20, "1m");
    const fetched = makeCandles("2026-01-01T00:19:00.000Z", 3, "1m");
    const merged = mergeNewClosedCandles(
      existing,
      fetched,
      "1m",
      new Date("2026-01-01T00:21:30.000Z")
    );
    const context = buildStrategyContext(merged.candles, "1m");

    assert.equal(merged.candles.at(-1)?.time, "2026-01-01T00:20:00.000Z");
    assert.equal(context.audit.ltfCandlesAnalyzed, 21);
  });
});

function trendCandles(direction: "up" | "down", count: number, timeframe: Timeframe): NormalizedCandle[] {
  const timeframeMs = timeframe === "1m" ? 60_000 : timeframe === "5m" ? 300_000 : timeframe === "15m" ? 900_000 : timeframe === "60m" ? 3_600_000 : timeframe === "240m" ? 14_400_000 : 86_400_000;
  const start = Date.parse("2026-01-01T00:00:00.000Z");
  const base = direction === "up" ? 100 : 130;

  return Array.from({ length: count }, (_, index) => {
    const drift = direction === "up" ? index * 0.8 : -index * 0.8;
    const timestamp = start + index * timeframeMs;
    const open = base + drift;
    const close = direction === "up" ? open + 0.55 : open - 0.55;
    const high = Math.max(open, close) + 0.35;
    const low = Math.min(open, close) - 0.35;

    return {
      time: new Date(timestamp).toISOString(),
      timestamp,
      open,
      high,
      low,
      close,
      volume: 1,
      closeTime: new Date(timestamp + timeframeMs).toISOString(),
      timeframe
    };
  });
}

function candlesFrom(values: Array<[number, number, number, number]>): NormalizedCandle[] {
  const start = Date.parse("2026-01-01T00:00:00.000Z");

  return values.map(([open, high, low, close], index) => {
    const timestamp = start + index * 300_000;

    return {
      time: new Date(timestamp).toISOString(),
      timestamp,
      open,
      high,
      low,
      close,
      volume: 1,
      closeTime: new Date(timestamp + 300_000).toISOString(),
      timeframe: "5m"
    };
  });
}

function makeCandles(startIso: string, count: number, timeframe: Timeframe): NormalizedCandle[] {
  const timeframeMs = timeframe === "1m" ? 60_000 : timeframe === "5m" ? 300_000 : timeframe === "15m" ? 900_000 : timeframe === "60m" ? 3_600_000 : timeframe === "240m" ? 14_400_000 : 86_400_000;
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
