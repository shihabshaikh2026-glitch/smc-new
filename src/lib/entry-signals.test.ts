import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NormalizedCandle, Timeframe } from "./candles.ts";
import {
  mergeNewSignals,
  scanEntrySignals,
  scanLiveClosedEntrySignals,
  type EntrySignal,
  type EntrySignalType,
  type StrategyMode
} from "./entry-signals.ts";
import type { StrategyContextResult } from "./strategy-context.ts";
import type { VisualMarker, VisualMarkerType } from "./visual-events.ts";

describe("confirmed entry engine", () => {
  it("generates RAPID BUY on a strong bullish breakout candle", () => {
    const candles = rapidBuyCandles();
    const result = scanEntrySignals(candles, "1m", "RAPID_MOMENTUM", {
      contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")
    });
    const signal = result.signals.find((item) => item.type === "RAPID_BUY");

    assert.ok(signal);
    assert.equal(signal.label, "RAPID BUY");
    assert.equal(signal.strategy, "RAPID_MOMENTUM");
    assert.equal(signal.rr >= 1.1, true);
    assert.equal(result.debug.rapidBuyCreated > 0, true);
  });

  it("generates RAPID SELL on a strong bearish breakout candle", () => {
    const candles = rapidSellCandles();
    const result = scanEntrySignals(candles, "1m", "RAPID_MOMENTUM", {
      contextProvider: contextProvider("BEARISH", "BEARISH_SETUP", "PREMIUM")
    });

    assert.equal(result.signals.some((item) => item.type === "RAPID_SELL" && item.label === "RAPID SELL"), true);
    assert.equal(result.debug.rapidSellCreated > 0, true);
  });

  it("blocks RAPID BUY when HTF is strongly bearish", () => {
    const result = scanEntrySignals(rapidBuyCandles(), "1m", "RAPID_MOMENTUM", {
      contextProvider: contextProvider("BEARISH", "BULLISH_SETUP", "DISCOUNT")
    });

    assert.equal(result.signals.some((item) => item.type === "RAPID_BUY"), false);
    assert.equal(result.debug.rapidRejectedByHTF > 0, true);
  });

  it("blocks RAPID SELL when HTF is strongly bullish", () => {
    const result = scanEntrySignals(rapidSellCandles(), "1m", "RAPID_MOMENTUM", {
      contextProvider: contextProvider("BULLISH", "BEARISH_SETUP", "PREMIUM")
    });

    assert.equal(result.signals.some((item) => item.type === "RAPID_SELL"), false);
    assert.equal(result.debug.rapidRejectedByHTF > 0, true);
  });

  it("rejects RAPID signal when the available target is below 1.1 RR", () => {
    const rapidTargetProvider = (...args: Parameters<ReturnType<typeof contextProvider>>) => {
      const context = contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")(...args);
      return {
        ...context,
        levels: [
          {
            price: 102.25,
            timeframe: "5m" as const,
            type: "SWING_HIGH" as const,
            strength: 20,
            touchedCount: 1,
            lastTouchedTime: null
          }
        ]
      };
    };
    const result = scanEntrySignals(rapidBuyCandles(), "1m", "RAPID_MOMENTUM", {
      contextProvider: rapidTargetProvider
    });

    assert.equal(result.signals.some((item) => item.type === "RAPID_BUY"), false);
    assert.equal(result.debug.rapidRejectedByRR > 0, true);
  });

  it("rejects an overextended RAPID candle in extreme volatility", () => {
    const extremeProvider = (...args: Parameters<ReturnType<typeof contextProvider>>) => {
      const context = contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")(...args);
      return { ...context, volatility: { ...context.volatility, status: "EXTREME" as const } };
    };
    const candles = rapidBuyCandles();
    candles[candles.length - 1] = replaceCandle(candles.at(-1)!, [100.24, 103, 100.1, 102.9]);
    const result = scanEntrySignals(candles, "1m", "RAPID_MOMENTUM", {
      contextProvider: extremeProvider
    });

    assert.equal(result.signals.some((item) => item.type === "RAPID_BUY"), false);
    assert.equal(result.debug.rapidRejectedByVolatility > 0, true);
  });

  it("rejects duplicate RAPID signals within 30 minutes and 50 pips", () => {
    const result = scanEntrySignals(rapidBuyCandles(true), "1m", "RAPID_MOMENTUM", {
      contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")
    });

    assert.equal(result.debug.rapidRejectedByDuplicate > 0, true);
  });

  it("BUYERS and SELLERS pressure markers are not RAPID signals by themselves", () => {
    const candles = rapidFlatCandles();
    const result = scanEntrySignals(candles, "1m", "RAPID_MOMENTUM", {
      markers: [marker("BUYERS", "bullish", candles, 14), marker("SELLERS", "bearish", candles, 15)],
      contextProvider: contextProvider("NEUTRAL", "NO_SETUP", "EQUILIBRIUM")
    });

    assert.equal(result.signals.length, 0);
  });

  it("creates Easy Mode BUY", () => {
    const result = scanEntrySignals(buyCandles(), "1m", "EASY_SCALP", {
      markers: buyMarkers(),
      contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")
    });

    assert.equal(result.signals.some((signal) => signal.type === "BUY" && signal.model === "CONTINUATION_SCALP"), true);
  });

  it("creates Easy Mode SELL", () => {
    const result = scanEntrySignals(sellCandles(), "1m", "EASY_SCALP", {
      markers: sellMarkers(),
      contextProvider: contextProvider("BEARISH", "BEARISH_SETUP", "PREMIUM")
    });

    assert.equal(result.signals.some((signal) => signal.type === "SELL" && signal.model === "CONTINUATION_SCALP"), true);
  });

  it("creates Normal Mode BUY", () => {
    const result = scanEntrySignals(buyCandles(), "1m", "NORMAL_SCALP", {
      markers: buyMarkers(),
      contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")
    });

    assert.equal(result.signals[0]?.type, "BUY");
    assert.equal(result.signals[0]?.model, "CONTINUATION_SCALP");
  });

  it("creates Normal Mode SELL", () => {
    const result = scanEntrySignals(sellCandles(), "1m", "NORMAL_SCALP", {
      markers: sellMarkers(),
      contextProvider: contextProvider("BEARISH", "BEARISH_SETUP", "PREMIUM")
    });

    assert.equal(result.signals[0]?.type, "SELL");
    assert.equal(result.signals[0]?.model, "CONTINUATION_SCALP");
  });

  it("creates Strict Mode BUY", () => {
    const result = scanEntrySignals(buyCandles(), "1m", "STRICT_PRO", {
      markers: buyMarkers(),
      contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")
    });

    assert.equal(result.signals[0]?.type, "BUY");
    assert.equal(result.signals[0]?.model, "STRICT_SMC");
  });

  it("creates Strict Mode SELL", () => {
    const result = scanEntrySignals(sellCandles(), "1m", "STRICT_PRO", {
      markers: sellMarkers(),
      contextProvider: contextProvider("BEARISH", "BEARISH_SETUP", "PREMIUM")
    });

    assert.equal(result.signals[0]?.type, "SELL");
    assert.equal(result.signals[0]?.model, "STRICT_SMC");
  });

  it("Strict blocks neutral HTF", () => {
    const result = scanEntrySignals(buyCandles(), "1m", "STRICT_PRO", {
      markers: buyMarkers(),
      contextProvider: contextProvider("NEUTRAL", "BULLISH_SETUP", "DISCOUNT")
    });

    assert.equal(result.signals.length, 0);
  });

  it("Easy allows neutral HTF", () => {
    const result = scanEntrySignals(buyCandles(), "1m", "EASY_SCALP", {
      markers: buyMarkers(),
      contextProvider: contextProvider("NEUTRAL", "BULLISH_SETUP", "DISCOUNT")
    });

    assert.equal(result.signals[0]?.type, "BUY");
  });

  it("Easy allows weak HTF when ITF leads direction", () => {
    const result = scanEntrySignals(buyCandles(), "1m", "EASY_SCALP", {
      markers: buyMarkers(),
      contextProvider: contextProvider("WEAK_CONTEXT", "BULLISH_SETUP", "DISCOUNT")
    });

    assert.equal(result.signals[0]?.type, "BUY");
    assert.equal(result.debug.htfWeakContextCount > 0, true);
    assert.equal(result.debug.htfEnoughDataFalse > 0, true);
  });

  it("Easy reversal may trade a valid sweep even when ITF is not aligned", () => {
    const candles = reversalBuyCandles();
    const result = scanEntrySignals(candles, "1m", "EASY_SCALP", {
      markers: reversalBuyMarkers(candles),
      contextProvider: contextProvider("WEAK_CONTEXT", "BEARISH_SETUP", "DISCOUNT")
    });

    assert.equal(result.signals.some((signal) => signal.model === "REVERSAL_SWEEP_SCALP"), true);
  });

  it("Normal reversal requires MSS or a retracement", () => {
    const candles = reversalBuyCandles();
    const markers = reversalBuyMarkers(candles).filter((item) => item.type !== "STRUCTURE");
    const result = scanEntrySignals(candles, "1m", "NORMAL_SCALP", {
      markers,
      contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")
    });

    assert.equal(result.signals.some((signal) => signal.model === "REVERSAL_SWEEP_SCALP"), false);
    assert.equal(
      result.debug.modelRejectedReasons.REVERSAL_SWEEP_SCALP.some((reason) => reason.includes("requires MSS or a retracement")),
      true
    );
  });

  it("HTF opposite blocks all modes", () => {
    for (const mode of ["EASY_SCALP", "NORMAL_SCALP", "STRICT_PRO"] as StrategyMode[]) {
      const result = scanEntrySignals(buyCandles(), "1m", mode, {
        markers: buyMarkers(),
        contextProvider: contextProvider("BEARISH", "BULLISH_SETUP", "DISCOUNT")
      });

      assert.equal(result.signals.length, 0);
    }
  });

  it("BUY is not created on the displacement candle", () => {
    const result = scanEntrySignals(buyCandles(), "1m", "EASY_SCALP", {
      markers: buyMarkers(),
      contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")
    });

    assert.notEqual(result.signals[0]?.debug.confirmationTime, result.signals[0]?.debug.displacementTime);
  });

  it("SELL is not created on the displacement candle", () => {
    const result = scanEntrySignals(sellCandles(), "1m", "EASY_SCALP", {
      markers: sellMarkers(),
      contextProvider: contextProvider("BEARISH", "BEARISH_SETUP", "PREMIUM")
    });

    assert.notEqual(result.signals[0]?.debug.confirmationTime, result.signals[0]?.debug.displacementTime);
  });

  it("Easy and Normal continuation do not require a liquidity sweep", () => {
    const markers = buyMarkers().filter((item) => item.type !== "SSL");

    for (const mode of ["EASY_SCALP", "NORMAL_SCALP"] as const) {
      const result = scanEntrySignals(buyCandles(), "1m", mode, {
        markers,
        contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")
      });

      assert.equal(result.signals.some((signal) => signal.model === "CONTINUATION_SCALP"), true);
    }
  });

  it("Strict rejects an opposite sweep after displacement", () => {
    const candles = buyCandles();
    const result = scanEntrySignals(candles, "1m", "STRICT_PRO", {
      markers: [...buyMarkers(), marker("BSL", "bearish", candles, 3)],
      contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")
    });

    assert.equal(result.signals.length, 0);
  });

  it("Strict confirmation must happen after retracement", () => {
    const candles = buyCandles();
    const result = scanEntrySignals(candles.slice(0, 5), "1m", "STRICT_PRO", {
      markers: buyMarkers().filter((item) => item.sourceIndex < 5),
      contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")
    });

    assert.equal(result.signals.length, 0);
  });

  it("Strict emits setup forming after sweep displacement and MSS without confirmation", () => {
    const candles = buyCandles().slice(0, 5);
    const result = scanEntrySignals(candles, "1m", "STRICT_PRO", {
      markers: buyMarkers().filter((item) => item.sourceIndex < 5),
      contextProvider: contextProvider("WEAK_CONTEXT", "BULLISH_SETUP", "DISCOUNT")
    });

    assert.equal(result.signals.length, 0);
    assert.equal(result.setupForming.some((setup) => setup.type === "SETUP_FORMING"), true);
    assert.equal(result.debug.setupFormingCount > 0, true);
  });

  it("RR below minimum is rejected", () => {
    const result = scanEntrySignals(buyCandles(), "1m", "STRICT_PRO", {
      markers: buyMarkers(),
      contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT", 103.2)
    });

    assert.equal(result.signals.length, 0);
    assert.equal(result.debug.topRejectionReasons.includes("RR below mode minimum."), true);
  });

  it("best candidate selection retains a confirmed Strict model", () => {
    const candles = buyCandles(14);
    const markers = [
      ...buyMarkers(),
      marker("SSL", "bullish", candles, 6),
      marker("BUYERS", "bullish", candles, 7),
      marker("STRUCTURE", "bullish", candles, 8)
    ];
    const result = scanEntrySignals(candles, "1m", "STRICT_PRO", {
      markers,
      maxSignals: 1,
      contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")
    });

    assert.equal(result.signals.length, 1);
    assert.equal(result.signals[0].model, "STRICT_SMC");
  });

  it("BUYERS and SELLERS are not treated as executable entries", () => {
    const candles = candlesFrom([
      [100, 101, 99, 100],
      [100, 101, 99, 100],
      [100, 101, 99, 100.1],
      [100.1, 101, 99.2, 100],
      [100, 100.9, 99.1, 100],
      [100, 101, 99, 100]
    ]);
    const result = scanEntrySignals(candles, "1m", "EASY_SCALP", {
      markers: [marker("BUYERS", "bullish", candles, 2), marker("SELLERS", "bearish", candles, 3)],
      contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")
    });

    assert.equal(result.signals.length, 0);
  });

  it("records model approval, conditions, RR, and model rejection reasons", () => {
    const result = scanEntrySignals(buyCandles(), "1m", "EASY_SCALP", {
      markers: buyMarkers().filter((item) => item.type !== "SSL"),
      contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")
    });
    const signal = result.signals.find((item) => item.model === "CONTINUATION_SCALP");

    assert.ok(signal);
    assert.equal(signal.debug.modelChecked, "CONTINUATION_SCALP");
    assert.equal(signal.debug.modelApproved, "CONTINUATION_SCALP");
    assert.equal(signal.debug.conditionsPassed >= 3, true);
    assert.equal(signal.debug.rr >= 1.1, true);
    assert.equal(result.debug.continuationModelChecked > 0, true);
    assert.equal(result.debug.continuationModelApproved > 0, true);
    assert.equal(Array.isArray(result.debug.modelRejectedReasons.REVERSAL_SWEEP_SCALP), true);
  });

  it("replay does not repaint a confirmed entry", () => {
    const candles = buyCandles(12);
    const first = scanEntrySignals(candles.slice(0, 7), "1m", "EASY_SCALP", {
      markers: buyMarkers().filter((item) => item.sourceIndex < 7),
      contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")
    });
    const later = scanEntrySignals(candles, "1m", "EASY_SCALP", {
      markers: buyMarkers(),
      contextProvider: contextProvider("BULLISH", "BULLISH_SETUP", "DISCOUNT")
    });
    const merged = mergeNewSignals(first.signals, later.signals);

    assert.equal(first.signals.length, 1);
    assert.equal(merged.filter((signal) => signal.id === first.signals[0].id).length, 1);
  });

  it("live mode ignores incomplete candle", () => {
    const existing = buyCandles(6);
    const fetched = buyCandles(8).slice(6);
    const result = scanLiveClosedEntrySignals(
      existing,
      fetched,
      "1m",
      "EASY_SCALP",
      new Date(existing.at(-1)!.closeTime)
    );

    assert.equal(result.debug.candlesChecked, 6);
  });
});

function buyCandles(count = 8): NormalizedCandle[] {
  const values: Array<[number, number, number, number]> = [
    [100, 101, 99, 100],
    [100, 101, 94, 98],
    [98, 103, 97, 102],
    [102, 105, 101, 104],
    [104, 104.4, 100, 101],
    [100.5, 104, 98.5, 103],
    [103, 104, 102, 103.4],
    [103.4, 104.2, 103, 103.8],
    [103.8, 104.5, 103.2, 104.1],
    [104.1, 105, 103.7, 104.6],
    [104.6, 105.3, 104, 105],
    [105, 105.5, 104.4, 105.2],
    [104, 108, 103, 107],
    [107, 109, 106, 108]
  ];

  while (values.length < count) {
    const last = values.at(-1)!;
    const open = last[3];
    values.push([open, open + 1, open - 0.6, open + 0.4]);
  }

  return candlesFrom(values.slice(0, count));
}

function sellCandles(): NormalizedCandle[] {
  return candlesFrom([
    [100, 101, 99, 100],
    [100, 106, 99, 102],
    [102, 103, 97, 98],
    [98, 99, 94, 95],
    [95, 99, 94.6, 98],
    [98.5, 101.5, 96, 97],
    [97, 98, 96.2, 96.6],
    [96.6, 97, 96, 96.2]
  ]);
}

function reversalBuyCandles(): NormalizedCandle[] {
  return candlesFrom([
    [100, 101, 99, 100],
    [100, 101, 94, 98],
    [98, 100, 93, 99.5],
    [99.5, 104, 99, 103.5],
    [103.5, 105, 102.5, 104]
  ]);
}

function rapidBuyCandles(includeDuplicate = false): NormalizedCandle[] {
  const values: Array<[number, number, number, number]> = Array.from(
    { length: 15 },
    (_, index) => [100 + index * 0.01, 100.5 + index * 0.01, 99.8 + index * 0.01, 100.1 + index * 0.01]
  );

  values.push([100.24, 102.3, 100.1, 102.2]);

  if (includeDuplicate) {
    values.push([101.2, 102.65, 101.1, 102.55]);
  }

  return candlesFrom(values);
}

function rapidSellCandles(): NormalizedCandle[] {
  const values: Array<[number, number, number, number]> = Array.from(
    { length: 15 },
    (_, index) => [100 - index * 0.01, 100.2 - index * 0.01, 99.5 - index * 0.01, 99.9 - index * 0.01]
  );

  values.push([99.76, 99.9, 97.7, 97.8]);
  return candlesFrom(values);
}

function rapidFlatCandles(): NormalizedCandle[] {
  return candlesFrom(
    Array.from({ length: 18 }, () => [100, 100.4, 99.7, 100.05] as [number, number, number, number])
  );
}

function buyMarkers(candles = buyCandles()): VisualMarker[] {
  return [
    marker("SSL", "bullish", candles, 1),
    marker("BUYERS", "bullish", candles, 2),
    marker("STRUCTURE", "bullish", candles, 3)
  ];
}

function sellMarkers(candles = sellCandles()): VisualMarker[] {
  return [
    marker("BSL", "bearish", candles, 1),
    marker("SELLERS", "bearish", candles, 2),
    marker("STRUCTURE", "bearish", candles, 3)
  ];
}

function reversalBuyMarkers(candles: NormalizedCandle[]): VisualMarker[] {
  return [
    marker("SSL", "bullish", candles, 1),
    marker("BUYERS", "bullish", candles, 3),
    marker("STRUCTURE", "bullish", candles, 3)
  ];
}

function marker(
  type: VisualMarkerType,
  direction: "bullish" | "bearish",
  candles: NormalizedCandle[],
  index: number
): VisualMarker {
  const candle = candles[index];

  return {
    id: `${type}-${candle.timestamp}-${index}`,
    type,
    direction,
    time: candle.time,
    timestamp: candle.timestamp,
    price: direction === "bullish" ? candle.low : candle.high,
    reason: `${type} test marker`,
    atr: 1,
    relatedSwingLevel: null,
    confirmationStatus: "confirmed",
    sourceIndex: index
  };
}

function contextProvider(
  htfBias: "BULLISH" | "BEARISH" | "NEUTRAL" | "WEAK_CONTEXT",
  itfSetup: "BULLISH_SETUP" | "BEARISH_SETUP" | "NO_SETUP",
  zone: "DISCOUNT" | "PREMIUM" | "EQUILIBRIUM",
  nearestTarget?: number
) {
  return (candles: NormalizedCandle[], timeframe: Timeframe): StrategyContextResult => ({
    roles: { ltf: timeframe, itf: "5m", htf: "15m" },
    htf: {
      timeframe: "15m",
      bias: htfBias,
      enoughData: htfBias !== "WEAK_CONTEXT",
      score: htfBias === "NEUTRAL" ? 0 : 70,
      confidence: htfBias === "NEUTRAL" ? 20 : 80,
      reasons: ["test context"],
      latestClosedCandleTime: candles.at(-1)?.closeTime ?? null
    },
    itf: {
      timeframe: "5m",
      setupDirection: itfSetup,
      setupValid: itfSetup !== "NO_SETUP",
      score: itfSetup === "NO_SETUP" ? 0 : 80,
      reasons: ["test setup"],
      latestClosedCandleTime: candles.at(-1)?.closeTime ?? null
    },
    location: {
      rangeHigh: 110,
      rangeLow: 90,
      equilibrium: 100,
      zone,
      scoreImpact: 1,
      reasons: ["test location"]
    },
    levels: nearestTarget
      ? [
          {
            price: nearestTarget,
            timeframe: "15m",
            type: "SWING_HIGH",
            strength: 70,
            touchedCount: 1,
            lastTouchedTime: candles.at(-1)?.time ?? null
          }
        ]
      : [],
    market: {
      regime: htfBias === "BEARISH" ? "TRENDING_BEARISH" : "TRENDING_BULLISH",
      confidence: 75,
      reasons: ["test regime"]
    },
    volatility: {
      ltfAtr: 1,
      itfAtr: 1,
      recentAtrAverage: 1,
      volatilityRatio: 1,
      status: "NORMAL",
      easy: { minVolatilityRatio: 0.5, maxVolatilityRatio: 2.8 },
      normal: { minVolatilityRatio: 0.7, maxVolatilityRatio: 2.2 },
      strict: { minVolatilityRatio: 0.8, maxVolatilityRatio: 1.8 }
    },
    session: {
      activeSession: "London/New York overlap",
      preferredForXauusd: true,
      startTimeUtc: "13:00 UTC",
      endTimeUtc: "16:00 UTC",
      sessionHigh: 110,
      sessionLow: 90
    },
    readiness: {
      longContextReadinessScore: 80,
      shortContextReadinessScore: 80,
      longReason: "test",
      shortReason: "test"
    },
    audit: {
      ltfCandlesAnalyzed: candles.length,
      itfCandlesUsed: candles.length,
      htfCandlesUsed: candles.length,
      htfBullishCount: 0,
      htfBearishCount: 0,
      htfNeutralCount: 0,
      htfWeakContextCount: 0,
      itfBullishSetupCount: 0,
      itfBearishSetupCount: 0,
      itfNoSetupCount: 0,
      premiumCount: 0,
      discountCount: 0,
      rangingCount: 0,
      trendingCount: 0,
      lowVolatilityCount: 0,
      extremeVolatilityCount: 0,
      preferredSessionCandlesCount: 0
    }
  });
}

function candlesFrom(values: Array<[number, number, number, number]>): NormalizedCandle[] {
  const start = Date.parse("2026-01-01T13:00:00.000Z");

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

function replaceCandle(
  candle: NormalizedCandle,
  [open, high, low, close]: [number, number, number, number]
): NormalizedCandle {
  return {
    ...candle,
    open,
    high,
    low,
    close
  };
}
