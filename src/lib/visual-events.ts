import { getCandleSeriesStats, type NormalizedCandle } from "./candles.ts";

export type VisualMarkerType =
  | "SSL"
  | "BSL"
  | "BUYERS"
  | "SELLERS"
  | "MOMENTUM"
  | "STRUCTURE";

export type MarkerDirection = "bullish" | "bearish" | "neutral";

export type VisualMarker = {
  id: string;
  type: VisualMarkerType;
  direction: MarkerDirection;
  time: string;
  timestamp: number;
  price: number;
  reason: string;
  atr: number | null;
  relatedSwingLevel: number | null;
  confirmationStatus: "confirmed";
  sourceIndex: number;
};

export type VisualEventSettings = {
  swingLookback: number;
  sweepAtrBuffer: number;
  minWickRatio: number;
  atrPeriod: number;
  displacementBodyAtr: number;
  bodyRatio: number;
  rangeMultiplier: number;
  maxDisplacementAtr: number;
  momentumCandles: number;
  momentumAtrMultiplier: number;
};

export type ConfirmedSwing = {
  type: "high" | "low";
  timestamp: number;
  time: string;
  level: number;
  pivotIndex: number;
  confirmationIndex: number;
};

export type VisualEventResult = {
  markers: VisualMarker[];
  swings: ConfirmedSwing[];
  invalidMarkersSkipped: number;
  summary: VisualEventSummary;
};

export type VisualEventSummary = {
  candlesAnalyzed: number;
  sslCount: number;
  bslCount: number;
  buyersCount: number;
  sellersCount: number;
  momentumCount: number;
  structureCount: number;
  invalidMarkersSkipped: number;
  replayModeActive: boolean;
  liveModeActive: boolean;
};

export const DEFAULT_EVENT_SETTINGS: VisualEventSettings = {
  swingLookback: 3,
  sweepAtrBuffer: 0.1,
  minWickRatio: 0.25,
  atrPeriod: 14,
  displacementBodyAtr: 1.2,
  bodyRatio: 0.65,
  rangeMultiplier: 1.5,
  maxDisplacementAtr: 2.5,
  momentumCandles: 3,
  momentumAtrMultiplier: 1.5
};

export function detectVisualEvents(
  candles: NormalizedCandle[],
  options: {
    settings?: Partial<VisualEventSettings>;
    replayModeActive?: boolean;
    liveModeActive?: boolean;
  } = {}
): VisualEventResult {
  const settings = { ...DEFAULT_EVENT_SETTINGS, ...options.settings };
  const stats = getCandleSeriesStats(candles);
  const markers: VisualMarker[] = [];
  const swings: ConfirmedSwing[] = [];
  let invalidMarkersSkipped = 0;
  let lastStructureDirection: MarkerDirection = "neutral";
  let lastHighSwing: ConfirmedSwing | null = null;
  let lastLowSwing: ConfirmedSwing | null = null;
  const summaryCounts = createMarkerSummary();

  for (let index = 0; index < candles.length; index += 1) {
    const confirmedSwing = confirmSwingAtIndex(candles, index, settings.swingLookback);

    if (confirmedSwing) {
      swings.push(confirmedSwing);
      if (confirmedSwing.type === "high") {
        lastHighSwing = confirmedSwing;
      } else {
        lastLowSwing = confirmedSwing;
      }
    }

    const candle = candles[index];
    const atr = calculateAtr(candles, index, settings.atrPeriod, stats);

    for (const marker of [
      detectLiquiditySweep(candles, index, atr, settings, lastLowSwing, "SSL"),
      detectLiquiditySweep(candles, index, atr, settings, lastHighSwing, "BSL"),
      detectImpulse(candles, index, atr, settings),
      detectMomentum(candles, index, atr, settings),
      detectStructure(candles, index, atr, lastHighSwing, lastLowSwing, lastStructureDirection)
    ]) {
      if (!marker) {
        continue;
      }

      if (!isValidMarker(marker)) {
        invalidMarkersSkipped += 1;
        continue;
      }

      markers.push(marker);
      incrementMarkerSummary(summaryCounts, marker.type);

      if (marker.type === "STRUCTURE") {
        lastStructureDirection = marker.direction;
      }
    }

    if (!Number.isFinite(candle.open + candle.high + candle.low + candle.close)) {
      invalidMarkersSkipped += 1;
    }
  }

  return {
    markers,
    swings,
    invalidMarkersSkipped,
    summary: summarizeMarkers(markers, candles.length, invalidMarkersSkipped, {
      replayModeActive: Boolean(options.replayModeActive),
      liveModeActive: Boolean(options.liveModeActive)
    }, summaryCounts)
  };
}

export function calculateAtr(
  candles: NormalizedCandle[],
  index: number,
  period = DEFAULT_EVENT_SETTINGS.atrPeriod,
  stats = getCandleSeriesStats(candles)
): number | null {
  if (index <= 0 || period <= 0) {
    return null;
  }

  const start = Math.max(1, index - period + 1);
  const end = Math.min(index + 1, stats.candleCount);

  if (end <= start) {
    return null;
  }

  return (stats.trueRangePrefix[end] - stats.trueRangePrefix[start]) / (end - start);
}

export function confirmSwingAtIndex(
  candles: NormalizedCandle[],
  confirmationIndex: number,
  lookback = DEFAULT_EVENT_SETTINGS.swingLookback
): ConfirmedSwing | null {
  const pivotIndex = confirmationIndex - lookback;

  if (pivotIndex < lookback || confirmationIndex >= candles.length) {
    return null;
  }

  const pivot = candles[pivotIndex];
  const start = pivotIndex - lookback;
  const end = pivotIndex + lookback;
  const window = candles.slice(start, end + 1);
  const isSwingHigh = window.every(
    (candle, offset) => offset === lookback || pivot.high > candle.high
  );
  const isSwingLow = window.every(
    (candle, offset) => offset === lookback || pivot.low < candle.low
  );

  if (isSwingHigh) {
    return {
      type: "high",
      timestamp: pivot.timestamp,
      time: pivot.time,
      level: pivot.high,
      pivotIndex,
      confirmationIndex
    };
  }

  if (isSwingLow) {
    return {
      type: "low",
      timestamp: pivot.timestamp,
      time: pivot.time,
      level: pivot.low,
      pivotIndex,
      confirmationIndex
    };
  }

  return null;
}

function detectLiquiditySweep(
  candles: NormalizedCandle[],
  index: number,
  atr: number | null,
  settings: VisualEventSettings,
  swing: ConfirmedSwing | null,
  type: "SSL" | "BSL"
): VisualMarker | null {
  if (!atr) {
    return null;
  }

  const candle = candles[index];

  if (!swing) {
    return null;
  }

  const range = candle.high - candle.low;

  if (range <= 0) {
    return null;
  }

  const buffer = atr * settings.sweepAtrBuffer;

  if (type === "SSL") {
    const lowerWick = Math.min(candle.open, candle.close) - candle.low;
    const swept = candle.low < swing.level - buffer && candle.close > swing.level;

    if (swept && lowerWick / range >= settings.minWickRatio) {
      return marker("SSL", "bullish", candle, index, candle.low, atr, swing.level, "Sell-side liquidity swept and reclaimed above the confirmed swing low.");
    }
  }

  if (type === "BSL") {
    const upperWick = candle.high - Math.max(candle.open, candle.close);
    const swept = candle.high > swing.level + buffer && candle.close < swing.level;

    if (swept && upperWick / range >= settings.minWickRatio) {
      return marker("BSL", "bearish", candle, index, candle.high, atr, swing.level, "Buy-side liquidity swept and rejected below the confirmed swing high.");
    }
  }

  return null;
}

function detectImpulse(
  candles: NormalizedCandle[],
  index: number,
  atr: number | null,
  settings: VisualEventSettings
): VisualMarker | null {
  if (!atr) {
    return null;
  }

  const candle = candles[index];
  const range = candle.high - candle.low;
  const body = Math.abs(candle.close - candle.open);

  if (range <= 0 || body <= 0) {
    return null;
  }

  const bodyAtr = body / atr;
  const expandedRange = range >= atr * settings.rangeMultiplier;
  const displacementBody =
    bodyAtr >= settings.displacementBodyAtr && bodyAtr <= settings.maxDisplacementAtr;
  const bodyDominates = body / range >= settings.bodyRatio;
  const closeLocation = (candle.close - candle.low) / range;

  if (displacementBody && bodyDominates && expandedRange && candle.close > candle.open && closeLocation >= 0.75) {
    return marker("BUYERS", "bullish", candle, index, candle.low, atr, null, "Bullish impulse candle with large body, expanded range, and close near high.");
  }

  if (displacementBody && bodyDominates && expandedRange && candle.close < candle.open && closeLocation <= 0.25) {
    return marker("SELLERS", "bearish", candle, index, candle.high, atr, null, "Bearish impulse candle with large body, expanded range, and close near low.");
  }

  return null;
}

function detectMomentum(
  candles: NormalizedCandle[],
  index: number,
  atr: number | null,
  settings: VisualEventSettings
): VisualMarker | null {
  if (!atr || index < settings.momentumCandles - 1) {
    return null;
  }

  let combinedRange = 0;
  let allBullish = true;
  let allBearish = true;
  let closesUp = true;
  let closesDown = true;

  for (let current = index - settings.momentumCandles + 1; current <= index; current += 1) {
    const candle = candles[current];
    combinedRange += candle.high - candle.low;
    allBullish = allBullish && candle.close > candle.open;
    allBearish = allBearish && candle.close < candle.open;

    if (current > index - settings.momentumCandles + 1) {
      const previous = candles[current - 1];
      closesUp = closesUp && candle.close > previous.close;
      closesDown = closesDown && candle.close < previous.close;
    }
  }

  const candle = candles[index];

  if (combinedRange <= atr * settings.momentumAtrMultiplier) {
    return null;
  }

  if (allBullish && closesUp) {
    return marker("MOMENTUM", "bullish", candle, index, candle.low, atr, null, "Three-candle bullish momentum burst with upward close progression.");
  }

  if (allBearish && closesDown) {
    return marker("MOMENTUM", "bearish", candle, index, candle.high, atr, null, "Three-candle bearish momentum burst with downward close progression.");
  }

  return null;
}

function detectStructure(
  candles: NormalizedCandle[],
  index: number,
  atr: number | null,
  swingHigh: ConfirmedSwing | null,
  swingLow: ConfirmedSwing | null,
  lastStructureDirection: MarkerDirection
): VisualMarker | null {
  const candle = candles[index];
  const previous = candles[index - 1];

  if (!previous) {
    return null;
  }

  if (swingHigh && previous.close <= swingHigh.level && candle.close > swingHigh.level) {
    const reason =
      lastStructureDirection === "bearish"
        ? "Bullish market structure shift after a prior bearish break."
        : "Bullish structure break above confirmed swing high.";

    return marker("STRUCTURE", "bullish", candle, index, candle.low, atr, swingHigh.level, reason);
  }

  if (swingLow && previous.close >= swingLow.level && candle.close < swingLow.level) {
    const reason =
      lastStructureDirection === "bullish"
        ? "Bearish market structure shift after a prior bullish break."
        : "Bearish structure break below confirmed swing low.";

    return marker("STRUCTURE", "bearish", candle, index, candle.high, atr, swingLow.level, reason);
  }

  return null;
}

function marker(
  type: VisualMarkerType,
  direction: MarkerDirection,
  candle: NormalizedCandle,
  sourceIndex: number,
  price: number,
  atr: number | null,
  relatedSwingLevel: number | null,
  reason: string
): VisualMarker {
  return {
    id: `${type}-${candle.timestamp}-${sourceIndex}`,
    type,
    direction,
    time: candle.time,
    timestamp: candle.timestamp,
    price,
    reason,
    atr: atr === null ? null : Number(atr.toFixed(5)),
    relatedSwingLevel,
    confirmationStatus: "confirmed",
    sourceIndex
  };
}

function isValidMarker(marker: VisualMarker) {
  return (
    Number.isFinite(marker.timestamp) &&
    Number.isFinite(marker.price)
  );
}

function summarizeMarkers(
  markers: VisualMarker[],
  candlesAnalyzed: number,
  invalidMarkersSkipped: number,
  modes: Pick<VisualEventSummary, "replayModeActive" | "liveModeActive">,
  counts = createMarkerSummary()
): VisualEventSummary {
  return {
    candlesAnalyzed,
    sslCount: counts.sslCount,
    bslCount: counts.bslCount,
    buyersCount: counts.buyersCount,
    sellersCount: counts.sellersCount,
    momentumCount: counts.momentumCount,
    structureCount: counts.structureCount,
    invalidMarkersSkipped,
    replayModeActive: modes.replayModeActive,
    liveModeActive: modes.liveModeActive
  };
}

function createMarkerSummary() {
  return {
    sslCount: 0,
    bslCount: 0,
    buyersCount: 0,
    sellersCount: 0,
    momentumCount: 0,
    structureCount: 0
  };
}

function incrementMarkerSummary(summary: ReturnType<typeof createMarkerSummary>, type: VisualMarkerType) {
  if (type === "SSL") summary.sslCount += 1;
  if (type === "BSL") summary.bslCount += 1;
  if (type === "BUYERS") summary.buyersCount += 1;
  if (type === "SELLERS") summary.sellersCount += 1;
  if (type === "MOMENTUM") summary.momentumCount += 1;
  if (type === "STRUCTURE") summary.structureCount += 1;
}
