import type { NormalizedCandle, Timeframe } from "./candles.ts";
import { filterClosedCandles } from "./candles.ts";
import {
  buildStrategyContext,
  type DirectionBias,
  type StrategyContextResult
} from "./strategy-context.ts";
import { calculateAtr, detectVisualEvents, type MarkerDirection, type VisualMarker, type VisualMarkerType } from "./visual-events.ts";

export type TradeDirection = "BUY" | "SELL";
export type EntrySignalType = TradeDirection | "RAPID_BUY" | "RAPID_SELL";
export type StrategyMode = "SIGNAL_TEST" | "RAPID_MOMENTUM" | "EASY_SCALP" | "NORMAL_SCALP" | "STRICT_PRO";
export type EntryModel = "STRICT_SMC" | "CONTINUATION_SCALP" | "REVERSAL_SWEEP_SCALP" | "RAPID_MOMENTUM";
export type ConfirmationType = "REJECTION" | "MICRO_MSS" | "STRONG_CLOSE" | "CONTINUATION" | "SHALLOW_PULLBACK";
export type StopMethod =
  | "SWEEP_EXTREME"
  | "RECENT_SWING"
  | "RETRACEMENT_INVALIDATION"
  | "CONTINUATION_STRUCTURE"
  | "CONTINUATION_PULLBACK"
  | "SWEEP_REJECTION"
  | "RAPID_RECENT_SWING"
  | "RAPID_CANDLE_EXTREME";

export type StrategyModeSettings = {
  label: string;
  minScore: number;
  minRR: number;
  retracementMin: number;
  retracementMax: number;
  maxSetupCandles: number;
  maxStopAtrMultiplier: number;
  maxDisplacementAtr: number;
};

export type SetupFormingStage =
  | "AWAITING_RETRACEMENT"
  | "AWAITING_CONFIRMATION"
  | "AWAITING_RISK"
  | "AWAITING_RR"
  | "AWAITING_SCORE";

export type SetupFormingMarker = {
  id: string;
  type: "SETUP_FORMING";
  direction: TradeDirection;
  time: string;
  timestamp: number;
  price: number;
  sourceIndex: number;
  stage: SetupFormingStage;
  reason: string;
  sequence: Array<"LIQUIDITY_SWEEP" | "DISPLACEMENT" | "MSS">;
};

export type EntrySignal = {
  id: string;
  type: EntrySignalType;
  label: string;
  strategy: "SMC" | "RAPID_MOMENTUM";
  model: EntryModel;
  confirmed: true;
  time: string;
  price: number;
  entry: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  rr: number;
  score: number;
  mode: StrategyMode;
  htfBias: DirectionBias;
  itfSetup: string;
  reason: string;
  sequence: Array<
    | "HTF_CONTEXT"
    | "ITF_SETUP"
    | "LIQUIDITY_SWEEP"
    | "DISPLACEMENT"
    | "MSS"
    | "RETRACEMENT"
    | "LTF_CONFIRMATION"
    | "RR_PASS"
    | "ENTRY"
  >;
  debug: {
    modelChecked: EntryModel;
    modelApproved: EntryModel;
    modelRejectedReason: string | null;
    conditionsPassed: number;
    rr: number;
    sweepTime: string | null;
    displacementTime: string;
    mssTime: string | null;
    retracementTime: string | null;
    confirmationTime: string;
    confirmationType: ConfirmationType;
    stopMethod: StopMethod;
    rejectionReasons: string[];
    candlesUsed: number;
    atr: number | null;
    bodyAtrRatio: number | null;
    bodyRatio: number | null;
    closeLocation: number | null;
    breakoutLevel: number | null;
    volatilityStatus: string | null;
    session: string | null;
  };
};

export type EntryDebugSummary = {
  candlesChecked: number;
  strictModelChecked: number;
  strictModelApproved: number;
  continuationModelChecked: number;
  continuationModelApproved: number;
  reversalModelChecked: number;
  reversalModelApproved: number;
  rapidBuyCreated: number;
  rapidSellCreated: number;
  rapidBuyRendered: number;
  rapidSellRendered: number;
  rapidRejectedByHTF: number;
  rapidRejectedByITF: number;
  rapidRejectedByWeakDisplacement: number;
  rapidRejectedByNoBreakout: number;
  rapidRejectedByVolatility: number;
  rapidRejectedByRR: number;
  rapidRejectedByDuplicate: number;
  rapidRejectedByNearbyHTFLevel: number;
  modelRejectedReasons: Record<EntryModel, string[]>;
  htfEnoughDataTrue: number;
  htfEnoughDataFalse: number;
  htfWeakContextCount: number;
  htfAllowed: number;
  itfAllowed: number;
  itfSetupCount: number;
  setupFormingCount: number;
  sweepFound: number;
  displacementFound: number;
  mssFound: number;
  retracementTouched: number;
  ltfConfirmationFound: number;
  confirmationFound: number;
  rrPassed: number;
  scorePassed: number;
  buyCreated: number;
  sellCreated: number;
  buySellRendered: number;
  generatedNotRendered: number;
  topRejectionReasons: string[];
};

export type EntrySignalResult = {
  signals: EntrySignal[];
  setupForming: SetupFormingMarker[];
  debug: EntryDebugSummary;
};

type Candidate = {
  type: TradeDirection;
  model: EntryModel;
  score: number;
  rr: number;
  conditionsPassed: number;
  confirmationIndex: number;
  stopDistance: number;
  signal: EntrySignal;
};

type ContextProvider = (candles: NormalizedCandle[], timeframe: Timeframe, index: number) => StrategyContextResult;
type MarkerIndex = Map<VisualMarkerType, VisualMarker[]>;
type ScalpMode = "SIGNAL_TEST" | "EASY_SCALP" | "NORMAL_SCALP";

export const STRATEGY_MODE_SETTINGS: Record<StrategyMode, StrategyModeSettings> = {
  SIGNAL_TEST: {
    label: "Signal Test Mode",
    minScore: 4,
    minRR: 1.1,
    retracementMin: 0.15,
    retracementMax: 0.8,
    maxSetupCandles: 25,
    maxStopAtrMultiplier: 4,
    maxDisplacementAtr: 3
  },
  RAPID_MOMENTUM: {
    label: "Rapid Momentum Mode",
    minScore: 6,
    minRR: 1.1,
    retracementMin: 0,
    retracementMax: 1,
    maxSetupCandles: 8,
    maxStopAtrMultiplier: 3.5,
    maxDisplacementAtr: 3.5
  },
  EASY_SCALP: {
    label: "Easy Scalp Mode",
    minScore: 4,
    minRR: 1.1,
    retracementMin: 0.15,
    retracementMax: 0.8,
    maxSetupCandles: 25,
    maxStopAtrMultiplier: 4,
    maxDisplacementAtr: 3
  },
  NORMAL_SCALP: {
    label: "Normal Scalp Mode",
    minScore: 6,
    minRR: 1.3,
    retracementMin: 0.25,
    retracementMax: 0.7,
    maxSetupCandles: 16,
    maxStopAtrMultiplier: 3,
    maxDisplacementAtr: 2.2
  },
  STRICT_PRO: {
    label: "Strict Professional Mode",
    minScore: 7,
    minRR: 1.5,
    retracementMin: 0.3,
    retracementMax: 0.6,
    maxSetupCandles: 12,
    maxStopAtrMultiplier: 2.5,
    maxDisplacementAtr: 1.8
  }
};

export function scanEntrySignals(
  candles: NormalizedCandle[],
  timeframe: Timeframe,
  mode: StrategyMode,
  options: {
    contextProvider?: ContextProvider;
    markers?: VisualMarker[];
    maxSignals?: number;
    spread?: number | null;
    maxRapidSpread?: number;
  } = {}
): EntrySignalResult {
  const settings = STRATEGY_MODE_SETTINGS[mode];
  const debug = emptyDebug(candles.length);
  const markers = options.markers ?? detectVisualEvents(candles).markers;
  const markerIndex = buildMarkerIndex(markers);
  const atrByIndex = buildAtrIndex(candles);
  const contextProvider = createContextCache(options.contextProvider ?? defaultContextProvider, candles, timeframe);
  const candidates: Candidate[] = [];
  const setupForming = new Map<string, SetupFormingMarker>();

  if (mode === "RAPID_MOMENTUM") {
    const rapidSignals = scanRapidMomentumSignals({
      candles: filterClosedCandles(candles, timeframe).candles,
      timeframe,
      contextProvider,
      debug,
      maxSignals: options.maxSignals ?? 20,
      spread: options.spread ?? null,
      maxSpread: options.maxRapidSpread ?? null
    });

    debug.buyCreated = 0;
    debug.sellCreated = 0;
    debug.buySellRendered = rapidSignals.length;
    debug.rapidBuyRendered = debug.rapidBuyCreated;
    debug.rapidSellRendered = debug.rapidSellCreated;

    return { signals: rapidSignals, setupForming: [], debug };
  }

  if (mode === "STRICT_PRO") {
    for (const type of ["BUY", "SELL"] as const) {
      candidates.push(
        ...scanStrictDirection({
          candles,
          timeframe,
          type,
          settings,
          markerIndex,
          atrByIndex,
          debug,
          setupForming,
          contextProvider
        })
      );
    }
  } else {
    for (const type of ["BUY", "SELL"] as const) {
      candidates.push(
        ...scanContinuationDirection({
          candles,
          timeframe,
          type,
          mode,
          settings,
          markerIndex,
          atrByIndex,
          debug,
          setupForming,
          contextProvider
        }),
        ...scanReversalDirection({
          candles,
          timeframe,
          type,
          mode,
          settings,
          markerIndex,
          atrByIndex,
          debug,
          setupForming,
          contextProvider
        })
      );
    }
  }

  const selected = selectBestCandidates(candidates, options.maxSignals ?? 20);
  const signals = selected.map((candidate) => candidate.signal);

  debug.buyCreated = signals.filter((signal) => signal.type === "BUY").length;
  debug.sellCreated = signals.filter((signal) => signal.type === "SELL").length;
  debug.buySellRendered = signals.length;
  debug.generatedNotRendered = Math.max(0, candidates.length - signals.length);
  debug.setupFormingCount = setupForming.size;

  return {
    signals,
    setupForming: [...setupForming.values()].sort((a, b) => a.sourceIndex - b.sourceIndex),
    debug
  };
}

function scanRapidMomentumSignals({
  candles,
  timeframe,
  contextProvider,
  debug,
  maxSignals,
  spread,
  maxSpread
}: {
  candles: NormalizedCandle[];
  timeframe: Timeframe;
  contextProvider: ContextProvider;
  debug: EntryDebugSummary;
  maxSignals: number;
  spread: number | null;
  maxSpread: number | null;
}): EntrySignal[] {
  const signals: EntrySignal[] = [];
  const minScore = STRATEGY_MODE_SETTINGS.RAPID_MOMENTUM.minScore;
  const minRR = STRATEGY_MODE_SETTINGS.RAPID_MOMENTUM.minRR;

  for (let index = 14; index < candles.length; index += 1) {
    const candle = candles[index];
    const atr = calculateAtr(candles, index, 14);

    if (!atr) {
      continue;
    }

    const body = Math.abs(candle.close - candle.open);
    const range = Math.max(candle.high - candle.low, 0.00001);
    const bodyAtrRatio = body / atr;
    const bodyRatio = body / range;
    const context = contextProvider(candles.slice(0, index + 1), timeframe, index);
    const previousAtr = calculateAtr(candles, index - 1, 14);
    const recent = candles.slice(Math.max(0, index - 8), index);
    const recentHigh = Math.max(...recent.map((item) => item.high));
    const recentLow = Math.min(...recent.map((item) => item.low));

    for (const direction of ["BUY", "SELL"] as const) {
      const rapidType: EntrySignalType = direction === "BUY" ? "RAPID_BUY" : "RAPID_SELL";
      const closeLocation = direction === "BUY" ? (candle.close - candle.low) / range : (candle.high - candle.close) / range;
      const breakoutLevel = direction === "BUY" ? recentHigh : recentLow;
      const hardOpposite =
        (direction === "BUY" && context.htf.bias === "BEARISH" && context.htf.score >= 60) ||
        (direction === "SELL" && context.htf.bias === "BULLISH" && context.htf.score >= 60);
      const itfOpposite =
        (direction === "BUY" && context.itf.setupDirection === "BEARISH_SETUP") ||
        (direction === "SELL" && context.itf.setupDirection === "BULLISH_SETUP");
      const directional = direction === "BUY" ? candle.close > candle.open : candle.close < candle.open;
      const breakout = direction === "BUY" ? candle.close > recentHigh : candle.close < recentLow;
      const volatilityExpanding = previousAtr !== null && atr >= previousAtr * 1.02;
      const tooExtended = context.volatility.status === "EXTREME" && bodyAtrRatio >= 2.5;

      if (hardOpposite) {
        debug.rapidRejectedByHTF += 1;
        addReject(debug, `${rapidType} rejected: HTF is strongly opposite.`, "RAPID_MOMENTUM");
        continue;
      }

      if (itfOpposite) {
        debug.rapidRejectedByITF += 1;
        addReject(debug, `${rapidType} rejected: ITF is opposite.`, "RAPID_MOMENTUM");
        continue;
      }

      if (!directional || bodyAtrRatio < 1.3 || bodyRatio < 0.65 || closeLocation < 0.75) {
        debug.rapidRejectedByWeakDisplacement += 1;
        addReject(debug, `${rapidType} rejected: displacement is below rapid threshold.`, "RAPID_MOMENTUM");
        continue;
      }

      if (!breakout) {
        debug.rapidRejectedByNoBreakout += 1;
        addReject(debug, `${rapidType} rejected: no recent range or swing breakout.`, "RAPID_MOMENTUM");
        continue;
      }

      if (context.volatility.status === "LOW" || !volatilityExpanding || tooExtended) {
        debug.rapidRejectedByVolatility += 1;
        addReject(debug, `${rapidType} rejected: volatility is not expanding safely.`, "RAPID_MOMENTUM");
        continue;
      }

      if (spread !== null && maxSpread !== null && spread > maxSpread) {
        debug.rapidRejectedByVolatility += 1;
        addReject(debug, `${rapidType} rejected: available spread is above the rapid limit.`, "RAPID_MOMENTUM");
        continue;
      }

      const buffer = atr * 0.1;
      const recentSwing = direction === "BUY"
        ? Math.min(candle.low, ...recent.slice(-6).map((item) => item.low))
        : Math.max(candle.high, ...recent.slice(-6).map((item) => item.high));
      const entry = candle.close;
      const stopLoss = direction === "BUY" ? recentSwing - buffer : recentSwing + buffer;
      const risk = direction === "BUY" ? entry - stopLoss : stopLoss - entry;

      if (risk <= 0 || risk > atr * 3.5) {
        debug.rapidRejectedByRR += 1;
        addReject(debug, `${rapidType} rejected: stop-loss is invalid or too wide.`, "RAPID_MOMENTUM");
        continue;
      }

      const targetLevels = context.levels
        .filter((level) => (direction === "BUY" ? level.price > entry : level.price < entry))
        .sort((a, b) => (direction === "BUY" ? a.price - b.price : b.price - a.price));
      const majorHtfLevel = targetLevels.find((level) => level.timeframe === context.roles.htf && level.strength >= 70);

      if (majorHtfLevel && Math.abs(majorHtfLevel.price - entry) < risk * minRR) {
        debug.rapidRejectedByNearbyHTFLevel += 1;
        addReject(debug, `${rapidType} rejected: major HTF level is too close to entry.`, "RAPID_MOMENTUM");
        continue;
      }

      const takeProfit = targetLevels[0]?.price ?? (direction === "BUY" ? entry + risk * minRR : entry - risk * minRR);
      const rr = Math.abs(takeProfit - entry) / risk;

      if (rr + 0.000001 < minRR) {
        debug.rapidRejectedByRR += 1;
        addReject(debug, `${rapidType} rejected: RR below 1.1.`, "RAPID_MOMENTUM");
        continue;
      }

      const duplicate = signals.some(
        (signal) =>
          signal.type === rapidType &&
          candle.timestamp - Date.parse(signal.time) <= 30 * 60_000 &&
          Math.abs(signal.entry - entry) <= 0.5
      );

      if (duplicate) {
        debug.rapidRejectedByDuplicate += 1;
        addReject(debug, `${rapidType} rejected: duplicate within 30 minutes or 50 pips.`, "RAPID_MOMENTUM");
        continue;
      }

      const itfAligned = direction === "BUY" ? context.itf.setupDirection === "BULLISH_SETUP" : context.itf.setupDirection === "BEARISH_SETUP";
      const htfNotOpposite = direction === "BUY" ? context.htf.bias !== "BEARISH" : context.htf.bias !== "BULLISH";
      const score =
        (htfNotOpposite ? 1 : 0) +
        (itfAligned ? 1 : 0) +
        2 +
        2 +
        (volatilityExpanding ? 1 : 0) +
        (closeLocation >= 0.75 ? 1 : 0) +
        (context.session.preferredForXauusd ? 1 : 0) +
        1;

      if (score < minScore) {
        addReject(debug, `${rapidType} rejected: score below rapid minimum.`, "RAPID_MOMENTUM");
        continue;
      }

      const signal: EntrySignal = {
        id: `${rapidType}-${candle.timestamp}`,
        type: rapidType,
        label: direction === "BUY" ? "RAPID BUY" : "RAPID SELL",
        strategy: "RAPID_MOMENTUM",
        model: "RAPID_MOMENTUM",
        confirmed: true,
        time: candle.closeTime,
        price: round(entry),
        entry: round(entry),
        entryPrice: round(entry),
        stopLoss: round(stopLoss),
        takeProfit: round(takeProfit),
        rr: round(rr),
        score,
        mode: "RAPID_MOMENTUM",
        htfBias: context.htf.bias,
        itfSetup: context.itf.setupDirection,
        reason: `${direction === "BUY" ? "Bullish" : "Bearish"} rapid displacement broke ${round(breakoutLevel)} with expanding volatility.`,
        sequence: ["HTF_CONTEXT", "ITF_SETUP", "DISPLACEMENT", "LTF_CONFIRMATION", "RR_PASS", "ENTRY"],
        debug: {
          modelChecked: "RAPID_MOMENTUM",
          modelApproved: "RAPID_MOMENTUM",
          modelRejectedReason: null,
          conditionsPassed: score,
          rr: round(rr),
          sweepTime: null,
          displacementTime: candle.time,
          mssTime: null,
          retracementTime: null,
          confirmationTime: candle.closeTime,
          confirmationType: "STRONG_CLOSE",
          stopMethod: "RAPID_RECENT_SWING",
          rejectionReasons: [],
          candlesUsed: index + 1,
          atr: round(atr),
          bodyAtrRatio: round(bodyAtrRatio),
          bodyRatio: round(bodyRatio),
          closeLocation: round(closeLocation),
          breakoutLevel: round(breakoutLevel),
          volatilityStatus: context.volatility.status,
          session: context.session.activeSession
        }
      };

      signals.push(signal);
      if (rapidType === "RAPID_BUY") debug.rapidBuyCreated += 1;
      else debug.rapidSellCreated += 1;
    }
  }

  return signals.slice(-maxSignals);
}

export function mergeNewSignals(existing: EntrySignal[], incoming: EntrySignal[]) {
  const byId = new Map(existing.map((signal) => [signal.id, signal]));

  for (const signal of incoming) {
    if (!byId.has(signal.id)) {
      byId.set(signal.id, signal);
    }
  }

  return [...byId.values()].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
}

export function scanLiveClosedEntrySignals(
  existingCandles: NormalizedCandle[],
  fetchedCandles: NormalizedCandle[],
  timeframe: Timeframe,
  mode: StrategyMode,
  now = new Date()
) {
  const closed = filterClosedCandles(fetchedCandles, timeframe, now).candles;
  const byTimestamp = new Map(existingCandles.map((candle) => [candle.timestamp, candle]));

  for (const candle of closed) {
    byTimestamp.set(candle.timestamp, candle);
  }

  return scanEntrySignals([...byTimestamp.values()].sort((a, b) => a.timestamp - b.timestamp), timeframe, mode);
}

function buildMarkerIndex(markers: VisualMarker[]): MarkerIndex {
  const index: MarkerIndex = new Map();

  for (const marker of markers) {
    const bucket = index.get(marker.type);

    if (bucket) {
      bucket.push(marker);
    } else {
      index.set(marker.type, [marker]);
    }
  }

  for (const bucket of index.values()) {
    bucket.sort((a, b) => a.sourceIndex - b.sourceIndex);
  }

  return index;
}

function buildAtrIndex(candles: NormalizedCandle[]) {
  return candles.map((_, index) => calculateAtr(candles, index));
}

function createContextCache(
  provider: ContextProvider,
  candles: NormalizedCandle[],
  timeframe: Timeframe
): ContextProvider {
  const cache = new Map<number, StrategyContextResult>();

  return (_candles, _timeframe, index) => {
    const cached = cache.get(index);

    if (cached) {
      return cached;
    }

    const context = provider(candles.slice(0, index + 1), timeframe, index);
    cache.set(index, context);
    return context;
  };
}

function markersInRange(markers: VisualMarker[], startIndex: number, endIndex: number) {
  const start = lowerBoundMarker(markers, startIndex);
  const range: VisualMarker[] = [];

  for (let index = start; index < markers.length && markers[index].sourceIndex <= endIndex; index += 1) {
    range.push(markers[index]);
  }

  return range;
}

function firstMarkerInRange(
  markers: VisualMarker[],
  startIndex: number,
  endIndex: number,
  direction?: MarkerDirection
) {
  const start = lowerBoundMarker(markers, startIndex);

  for (let index = start; index < markers.length && markers[index].sourceIndex <= endIndex; index += 1) {
    if (!direction || markers[index].direction === direction) {
      return markers[index];
    }
  }

  return null;
}

function hasMarkerAfter(markers: VisualMarker[], startIndex: number, endIndex: number) {
  const marker = firstMarkerInRange(markers, startIndex + 1, endIndex);
  return marker !== null;
}

function lowerBoundMarker(markers: VisualMarker[], sourceIndex: number) {
  let low = 0;
  let high = markers.length;

  while (low < high) {
    const mid = Math.floor((low + high) / 2);

    if (markers[mid].sourceIndex < sourceIndex) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  return low;
}

function scanStrictDirection({
  candles,
  timeframe,
  type,
  settings,
  markerIndex,
  atrByIndex,
  debug,
  setupForming,
  contextProvider
}: {
  candles: NormalizedCandle[];
  timeframe: Timeframe;
  type: TradeDirection;
  settings: StrategyModeSettings;
  markerIndex: MarkerIndex;
  atrByIndex: Array<number | null>;
  debug: EntryDebugSummary;
  setupForming: Map<string, SetupFormingMarker>;
  contextProvider: ContextProvider;
}): Candidate[] {
  const sweepType = type === "BUY" ? "SSL" : "BSL";
  const oppositeSweepType = type === "BUY" ? "BSL" : "SSL";
  const displacementType = type === "BUY" ? "BUYERS" : "SELLERS";
  const structureDirection = type === "BUY" ? "bullish" : "bearish";
  const candidates: Candidate[] = [];
  const sweepMarkers = markerIndex.get(sweepType) ?? [];
  const displacementMarkers = markerIndex.get(displacementType) ?? [];
  const structureMarkers = markerIndex.get("STRUCTURE") ?? [];
  const oppositeSweepMarkers = markerIndex.get(oppositeSweepType) ?? [];
  const reject = (reason: string) => addReject(debug, reason, "STRICT_SMC");

  for (const sweep of sweepMarkers) {
    debug.strictModelChecked += 1;
    debug.sweepFound += 1;

    for (const displacement of markersInRange(
      displacementMarkers,
      sweep.sourceIndex + 1,
      sweep.sourceIndex + settings.maxSetupCandles
    )) {
      const atr = atrByIndex[displacement.sourceIndex] ?? averageRange(candles.slice(Math.max(0, displacement.sourceIndex - 14), displacement.sourceIndex + 1));

      if (!atr) {
        reject("ATR unavailable for displacement.");
        continue;
      }

      const displacementCandle = candles[displacement.sourceIndex];
      const displacementBodyAtr = Math.abs(displacementCandle.close - displacementCandle.open) / atr;

      if (displacementBodyAtr > settings.maxDisplacementAtr) {
        reject("Displacement candle exceeds mode max ATR.");
        continue;
      }

      if (hasMarkerAfter(oppositeSweepMarkers, displacement.sourceIndex, candles.length)) {
        reject("Opposite sweep appeared after displacement.");
        continue;
      }

      debug.displacementFound += 1;

      const mss = firstMarkerInRange(
        structureMarkers,
        displacement.sourceIndex + 1,
        sweep.sourceIndex + settings.maxSetupCandles,
        structureDirection
      );

      if (!mss) {
        reject("MSS not found after displacement.");
        continue;
      }

      debug.mssFound += 1;

      const retracement = findRetracement(candles, type, sweep.sourceIndex, displacement.sourceIndex, mss.sourceIndex, settings);

      if (!retracement) {
        addSetupForming(setupForming, {
          candles,
          type,
          sweep,
          displacement,
          mss,
          stage: "AWAITING_RETRACEMENT",
          reason: "Sweep, displacement, and MSS are present; waiting for retracement into the entry zone."
        });
        reject("Retracement did not touch allowed zone.");
        continue;
      }

      debug.retracementTouched += 1;

      const confirmation = findConfirmation(candles, type, retracement.index, settings, "STRICT_PRO");

      if (!confirmation) {
        addSetupForming(setupForming, {
          candles,
          type,
          sweep,
          displacement,
          mss,
          stage: "AWAITING_CONFIRMATION",
          reason: "Retracement touched the entry zone; waiting for LTF confirmation."
        });
        reject("LTF confirmation not found after retracement.");
        continue;
      }

      if (confirmation.index === displacement.sourceIndex) {
        reject("Entry cannot be created on displacement candle.");
        continue;
      }

      debug.ltfConfirmationFound += 1;
      debug.confirmationFound += 1;

      const contextCandles = candles.slice(0, confirmation.index + 1);
      const context = contextProvider(contextCandles, timeframe, confirmation.index);
      countContextDebug(debug, context);
      const contextCheck = validateContext(type, "STRICT_PRO", context);

      if (!contextCheck.htfAllowed) {
        reject(contextCheck.reason);
        continue;
      }

      debug.htfAllowed += 1;

      if (!contextCheck.itfAllowed) {
        reject(contextCheck.reason);
        continue;
      }

      debug.itfAllowed += 1;

      const risk = calculateRisk(candles, type, sweep.sourceIndex, retracement.index, confirmation.index, atr, settings);

      if (!risk) {
        addSetupForming(setupForming, {
          candles,
          type,
          sweep,
          displacement,
          mss,
          stage: "AWAITING_RISK",
          reason: "Confirmation exists, but no valid structural stop is available yet."
        });
        reject("No valid structural stop available.");
        continue;
      }

      if (risk.stopDistance > settings.maxStopAtrMultiplier * atr) {
        addSetupForming(setupForming, {
          candles,
          type,
          sweep,
          displacement,
          mss,
          stage: "AWAITING_RISK",
          reason: "Confirmation exists, but stop distance is still too wide for the mode."
        });
        reject("Stop distance exceeds mode ATR limit.");
        continue;
      }

      const entry = candles[confirmation.index].close;
      const takeProfit = chooseTakeProfit(type, entry, risk.stopDistance, settings.minRR, context);
      const rr = Math.abs(takeProfit - entry) / risk.stopDistance;

      if (rr + 0.000001 < settings.minRR) {
        addSetupForming(setupForming, {
          candles,
          type,
          sweep,
          displacement,
          mss,
          stage: "AWAITING_RR",
          reason: "Confirmation exists, but risk/reward has not reached the mode minimum."
        });
        reject("RR below mode minimum.");
        continue;
      }

      if (targetHitBeforeConfirmation(candles, type, takeProfit, retracement.index, confirmation.index)) {
        addSetupForming(setupForming, {
          candles,
          type,
          sweep,
          displacement,
          mss,
          stage: "AWAITING_RR",
          reason: "The target was reached before confirmation, so this setup is no longer a fresh entry."
        });
        reject("Target already hit before confirmation.");
        continue;
      }

      debug.rrPassed += 1;

      const score = scoreCandidate(type, context, {
        sweep: true,
        displacement: true,
        mss: true,
        volatilityOk: context.volatility.status === "NORMAL" || context.volatility.status === "HIGH",
        preferredSession: context.session.preferredForXauusd
      });
      const adjustedScore = adjustScoreForMode(score, "STRICT_PRO", context);

      if (adjustedScore < settings.minScore) {
        addSetupForming(setupForming, {
          candles,
          type,
          sweep,
          displacement,
          mss,
          stage: "AWAITING_SCORE",
          reason: "The full pattern exists, but confluence score is below the mode minimum."
        });
        reject("Score below mode minimum.");
        continue;
      }

      debug.scorePassed += 1;

      const signal = createSignal({
        type,
        mode: "STRICT_PRO",
        model: "STRICT_SMC",
        candles,
        context,
        sweep,
        displacement,
        mss,
        retracementIndex: retracement.index,
        confirmationIndex: confirmation.index,
        confirmationType: confirmation.type,
        entry,
        stopLoss: risk.stopLoss,
        takeProfit,
        rr,
        score: adjustedScore,
        stopMethod: risk.stopMethod,
        modelRejectedReason: null,
        conditionsPassed: 7,
        sequence: [
          "HTF_CONTEXT",
          "ITF_SETUP",
          "LIQUIDITY_SWEEP",
          "DISPLACEMENT",
          "MSS",
          "RETRACEMENT",
          "LTF_CONFIRMATION",
          "RR_PASS",
          "ENTRY"
        ]
      });

      debug.strictModelApproved += 1;
      candidates.push({
        type,
        model: "STRICT_SMC",
        score: adjustedScore,
        rr,
        conditionsPassed: 7,
        confirmationIndex: confirmation.index,
        stopDistance: risk.stopDistance,
        signal
      });
    }
  }

  return candidates;
}

function scanContinuationDirection({
  candles,
  timeframe,
  type,
  mode,
  settings,
  markerIndex,
  atrByIndex,
  debug,
  setupForming,
  contextProvider
}: {
  candles: NormalizedCandle[];
  timeframe: Timeframe;
  type: TradeDirection;
  mode: ScalpMode;
  settings: StrategyModeSettings;
  markerIndex: MarkerIndex;
  atrByIndex: Array<number | null>;
  debug: EntryDebugSummary;
  setupForming: Map<string, SetupFormingMarker>;
  contextProvider: ContextProvider;
}): Candidate[] {
  const pressureType = type === "BUY" ? "BUYERS" : "SELLERS";
  const structureDirection = type === "BUY" ? "bullish" : "bearish";
  const pressureMarkers = markerIndex.get(pressureType) ?? [];
  const structureMarkers = markerIndex.get("STRUCTURE") ?? [];
  const candidates: Candidate[] = [];
  const reject = (reason: string) => addReject(debug, reason, "CONTINUATION_SCALP");

  for (const pressure of pressureMarkers) {
    debug.continuationModelChecked += 1;

    const limit = Math.min(candles.length - 1, pressure.sourceIndex + settings.maxSetupCandles);
    const structure =
      markerToStructureBreak(firstMarkerInRange(structureMarkers, pressure.sourceIndex + 1, limit, structureDirection)) ??
      findContinuationBreak(candles, pressure.sourceIndex, limit, type);

    if (!structure) {
      reject(`${type} CONTINUATION_SCALP rejected: structure break or continuation not found.`);
      continue;
    }

    debug.displacementFound += 1;
    debug.mssFound += 1;

    const confirmation = findContinuationConfirmation(
      candles,
      type,
      structure.index,
      limit,
      pressure.sourceIndex,
      settings
    );

    if (!confirmation) {
      reject(`${type} CONTINUATION_SCALP rejected: shallow pullback or continuation candle not found.`);
      continue;
    }

    debug.ltfConfirmationFound += 1;
    debug.confirmationFound += 1;

    const contextCandles = candles.slice(0, confirmation.index + 1);
    const context = contextProvider(contextCandles, timeframe, confirmation.index);
    countContextDebug(debug, context);

    const contextCheck = validateScalpContext(type, mode, context, "CONTINUATION_SCALP");

    if (!contextCheck.allowed) {
      reject(contextCheck.reason);
      continue;
    }

    const atr = atrByIndex[confirmation.index] ?? averageRange(candles.slice(Math.max(0, confirmation.index - 14), confirmation.index + 1));

    if (!atr) {
      reject(`${type} CONTINUATION_SCALP rejected: ATR unavailable.`);
      continue;
    }

    const risk = calculateScalpRisk(
      candles,
      type,
      pressure.sourceIndex,
      structure.index,
      confirmation.index,
      atr,
      settings.maxStopAtrMultiplier,
      "CONTINUATION_SCALP"
    );

    if (!risk) {
      reject(`${type} CONTINUATION_SCALP rejected: no valid stop found.`);
      continue;
    }

    const entry = candles[confirmation.index].close;
    const takeProfit = chooseTakeProfit(type, entry, risk.stopDistance, settings.minRR, context);
    const rr = Math.abs(takeProfit - entry) / risk.stopDistance;

    if (rr + 0.000001 < settings.minRR) {
      reject(`${type} CONTINUATION_SCALP rejected: RR below mode minimum.`);
      continue;
    }

    debug.rrPassed += 1;

    const conditionsPassed = 4 + (contextCheck.bonusConditions ?? 0) + (confirmation.type === "CONTINUATION" ? 1 : 0);
    const score = scoreCandidate(type, context, {
      sweep: false,
      displacement: true,
      mss: true,
      volatilityOk: context.volatility.status === "NORMAL" || context.volatility.status === "HIGH",
      preferredSession: context.session.preferredForXauusd
    }) + (confirmation.type === "CONTINUATION" ? 1 : 0) + (context.itf.setupValid ? 1 : 0);

    if (conditionsPassed < (mode === "EASY_SCALP" ? 3 : 4) || score < settings.minScore) {
      reject(`${type} CONTINUATION_SCALP rejected: confluence score below mode minimum.`);
      continue;
    }

    debug.scorePassed += 1;
    debug.continuationModelApproved += 1;

    const signal = createSignal({
      type,
      mode,
      model: "CONTINUATION_SCALP",
      candles,
      context,
      sweep: null,
      displacement: pressure,
      mss: structure.marker,
      retracementIndex: confirmation.type === "SHALLOW_PULLBACK" ? confirmation.index : null,
      confirmationIndex: confirmation.index,
      confirmationType: confirmation.type,
      entry,
      stopLoss: risk.stopLoss,
      takeProfit,
      rr,
      score,
      stopMethod: risk.stopMethod,
      modelRejectedReason: null,
      conditionsPassed,
      sequence: [
        "HTF_CONTEXT",
        "ITF_SETUP",
        "DISPLACEMENT",
        "MSS",
        ...(confirmation.type === "SHALLOW_PULLBACK" ? (["RETRACEMENT"] as const) : []),
        "LTF_CONFIRMATION",
        "RR_PASS",
        "ENTRY"
      ]
    });

    candidates.push({
      type,
      model: "CONTINUATION_SCALP",
      score,
      rr,
      conditionsPassed,
      confirmationIndex: confirmation.index,
      stopDistance: risk.stopDistance,
      signal
    });
  }

  return candidates;
}

function scanReversalDirection({
  candles,
  timeframe,
  type,
  mode,
  settings,
  markerIndex,
  atrByIndex,
  debug,
  setupForming,
  contextProvider
}: {
  candles: NormalizedCandle[];
  timeframe: Timeframe;
  type: TradeDirection;
  mode: ScalpMode;
  settings: StrategyModeSettings;
  markerIndex: MarkerIndex;
  atrByIndex: Array<number | null>;
  debug: EntryDebugSummary;
  setupForming: Map<string, SetupFormingMarker>;
  contextProvider: ContextProvider;
}): Candidate[] {
  const sweepType = type === "BUY" ? "SSL" : "BSL";
  const oppositeSweepType = type === "BUY" ? "BSL" : "SSL";
  const pressureType = type === "BUY" ? "BUYERS" : "SELLERS";
  const structureDirection = type === "BUY" ? "bullish" : "bearish";
  const sweepMarkers = markerIndex.get(sweepType) ?? [];
  const pressureMarkers = markerIndex.get(pressureType) ?? [];
  const structureMarkers = markerIndex.get("STRUCTURE") ?? [];
  const oppositeSweepMarkers = markerIndex.get(oppositeSweepType) ?? [];
  const candidates: Candidate[] = [];
  const reject = (reason: string) => addReject(debug, reason, "REVERSAL_SWEEP_SCALP");

  for (const sweep of sweepMarkers) {
    debug.reversalModelChecked += 1;
    debug.sweepFound += 1;

    const limit = Math.min(candles.length - 1, sweep.sourceIndex + settings.maxSetupCandles);
    const confirmation = findReversalConfirmation(
      candles,
      type,
      sweep.sourceIndex,
      limit,
      sweep,
      pressureMarkers
    );

    if (hasMarkerAfter(oppositeSweepMarkers, sweep.sourceIndex, limit)) {
      reject(`${type} REVERSAL_SWEEP_SCALP rejected: opposite sweep appeared after the sweep.`);
      continue;
    }

    if (!confirmation) {
      reject(`${type} REVERSAL_SWEEP_SCALP rejected: requires rejection plus displacement or a strong close back through the sweep level.`);
      continue;
    }

    const pressure = firstMarkerInRange(
      pressureMarkers,
      confirmation.rejectionIndex,
      confirmation.index,
      type === "BUY" ? "bullish" : "bearish"
    );
    const mss = firstMarkerInRange(
      structureMarkers,
      sweep.sourceIndex + 1,
      confirmation.index,
      structureDirection
    );
    const retracementIndex = findScalpRetracement(candles, type, sweep.sourceIndex, confirmation.index);

    if (mode === "NORMAL_SCALP" && !mss && retracementIndex === null) {
      reject(`${type} REVERSAL_SWEEP_SCALP rejected: Normal mode requires MSS or a retracement.`);
      continue;
    }

    if (pressure) debug.displacementFound += 1;
    if (mss) debug.mssFound += 1;
    if (retracementIndex !== null) debug.retracementTouched += 1;
    debug.ltfConfirmationFound += 1;
    debug.confirmationFound += 1;

    const contextCandles = candles.slice(0, confirmation.index + 1);
    const context = contextProvider(contextCandles, timeframe, confirmation.index);
    countContextDebug(debug, context);

    const contextCheck = validateScalpContext(type, mode, context, "REVERSAL_SWEEP_SCALP");

    if (!contextCheck.allowed) {
      reject(contextCheck.reason);
      continue;
    }

    const atr = atrByIndex[confirmation.index] ?? averageRange(candles.slice(Math.max(0, confirmation.index - 14), confirmation.index + 1));

    if (!atr) {
      reject(`${type} REVERSAL_SWEEP_SCALP rejected: ATR unavailable.`);
      continue;
    }

    const structureIndex = pressure?.sourceIndex ?? mss?.sourceIndex ?? sweep.sourceIndex;
    const risk = calculateScalpRisk(
      candles,
      type,
      sweep.sourceIndex,
      structureIndex,
      confirmation.index,
      atr,
      settings.maxStopAtrMultiplier,
      "REVERSAL_SWEEP_SCALP"
    );

    if (!risk) {
      reject(`${type} REVERSAL_SWEEP_SCALP rejected: no valid stop found.`);
      continue;
    }

    const entry = candles[confirmation.index].close;
    const takeProfit = chooseTakeProfit(type, entry, risk.stopDistance, settings.minRR, context);
    const rr = Math.abs(takeProfit - entry) / risk.stopDistance;

    if (rr + 0.000001 < settings.minRR) {
      reject(`${type} REVERSAL_SWEEP_SCALP rejected: RR below mode minimum.`);
      continue;
    }

    debug.rrPassed += 1;

    const conditionsPassed =
      4 +
      (pressure ? 1 : 0) +
      (confirmation.hasStrongClose ? 1 : 0) +
      (mss || retracementIndex !== null ? 1 : 0);
    const score = scoreCandidate(type, context, {
      sweep: true,
      displacement: Boolean(pressure) || confirmation.hasStrongClose,
      mss: Boolean(mss),
      volatilityOk: context.volatility.status === "NORMAL" || context.volatility.status === "HIGH",
      preferredSession: context.session.preferredForXauusd
    }) + (confirmation.type === "REJECTION" ? 1 : 0);

    if (conditionsPassed < (mode === "EASY_SCALP" ? 3 : 4) || score < settings.minScore) {
      reject(`${type} REVERSAL_SWEEP_SCALP rejected: confluence score below mode minimum.`);
      continue;
    }

    debug.scorePassed += 1;
    debug.reversalModelApproved += 1;

    const signal = createSignal({
      type,
      mode,
      model: "REVERSAL_SWEEP_SCALP",
      candles,
      context,
      sweep,
      displacement: pressure ?? sweep,
      mss,
      retracementIndex,
      confirmationIndex: confirmation.index,
      confirmationType: confirmation.type,
      entry,
      stopLoss: risk.stopLoss,
      takeProfit,
      rr,
      score,
      stopMethod: risk.stopMethod,
      modelRejectedReason: null,
      conditionsPassed,
      sequence: [
        "HTF_CONTEXT",
        "LIQUIDITY_SWEEP",
        "DISPLACEMENT",
        ...(mss ? (["MSS"] as const) : []),
        ...(retracementIndex !== null ? (["RETRACEMENT"] as const) : []),
        "LTF_CONFIRMATION",
        "RR_PASS",
        "ENTRY"
      ]
    });

    candidates.push({
      type,
      model: "REVERSAL_SWEEP_SCALP",
      score,
      rr,
      conditionsPassed,
      confirmationIndex: confirmation.index,
      stopDistance: risk.stopDistance,
      signal
    });
  }

  return candidates;
}

type StructureBreak = {
  index: number;
  marker: VisualMarker;
  level: number;
};

function markerToStructureBreak(marker: VisualMarker | null): StructureBreak | null {
  if (!marker) {
    return null;
  }

  return {
    index: marker.sourceIndex,
    marker,
    level: marker.relatedSwingLevel ?? marker.price
  };
}

function findContinuationBreak(
  candles: NormalizedCandle[],
  startIndex: number,
  endIndex: number,
  type: TradeDirection
): StructureBreak | null {
  const lookback = Math.min(5, Math.max(2, endIndex - startIndex));

  for (let index = startIndex + 1; index <= endIndex; index += 1) {
    const windowStart = Math.max(0, index - lookback);
    const window = candles.slice(windowStart, index);

    if (window.length === 0) {
      continue;
    }

    const recentHigh = Math.max(...window.map((candle) => candle.high));
    const recentLow = Math.min(...window.map((candle) => candle.low));
    const candle = candles[index];

    if (type === "BUY" && candle.close > recentHigh && candle.close > candle.open) {
      return {
        index,
        level: recentHigh,
        marker: {
          id: `STRUCTURE-${candle.timestamp}-${index}`,
          type: "STRUCTURE",
          direction: "bullish",
          time: candle.time,
          timestamp: candle.timestamp,
          price: candle.low,
          reason: "Continuation structure break above recent high.",
          atr: null,
          relatedSwingLevel: recentHigh,
          confirmationStatus: "confirmed",
          sourceIndex: index
        }
      };
    }

    if (type === "SELL" && candle.close < recentLow && candle.close < candle.open) {
      return {
        index,
        level: recentLow,
        marker: {
          id: `STRUCTURE-${candle.timestamp}-${index}`,
          type: "STRUCTURE",
          direction: "bearish",
          time: candle.time,
          timestamp: candle.timestamp,
          price: candle.high,
          reason: "Continuation structure break below recent low.",
          atr: null,
          relatedSwingLevel: recentLow,
          confirmationStatus: "confirmed",
          sourceIndex: index
        }
      };
    }
  }

  return null;
}

function findContinuationConfirmation(
  candles: NormalizedCandle[],
  type: TradeDirection,
  startIndex: number,
  endIndex: number,
  anchorIndex: number,
  settings: StrategyModeSettings
): { index: number; type: ConfirmationType; priceLevel: number } | null {
  const anchor = candles[anchorIndex];
  const anchorRange = Math.max(anchor.high - anchor.low, 0.00001);
  const pullbackFloor = type === "BUY"
    ? anchor.high - anchorRange * settings.retracementMax
    : anchor.low + anchorRange * settings.retracementMax;

  for (let index = Math.max(startIndex + 1, anchorIndex + 1); index <= endIndex; index += 1) {
    const candle = candles[index];
    const previous = candles[index - 1];
    const range = Math.max(candle.high - candle.low, 0.00001);
    const body = Math.abs(candle.close - candle.open);
    const closeLocation = type === "BUY" ? (candle.close - candle.low) / range : (candle.high - candle.close) / range;
    const continuation =
      type === "BUY"
        ? candle.close > previous.high && candle.close > candle.open
        : candle.close < previous.low && candle.close < candle.open;
    const shallowPullback =
      type === "BUY"
        ? candle.low >= pullbackFloor && candle.close > candle.open && closeLocation >= 0.55
        : candle.high <= pullbackFloor && candle.close < candle.open && closeLocation >= 0.55;
    const strongClose = body / range >= 0.55 && (type === "BUY" ? closeLocation >= 0.65 : closeLocation >= 0.65);

    if (continuation) {
      return { index, type: "CONTINUATION", priceLevel: candle.close };
    }

    if (shallowPullback) {
      return { index, type: strongClose ? "STRONG_CLOSE" : "SHALLOW_PULLBACK", priceLevel: candle.close };
    }
  }

  return null;
}

function findReversalConfirmation(
  candles: NormalizedCandle[],
  type: TradeDirection,
  startIndex: number,
  endIndex: number,
  sweep: VisualMarker,
  pressureMarkers: VisualMarker[]
): {
  index: number;
  type: ConfirmationType;
  priceLevel: number;
  rejectionIndex: number;
  hasStrongClose: boolean;
} | null {
  const buffer = Math.max(0.00001, (candles[startIndex].high - candles[startIndex].low) * 0.1);
  const direction: MarkerDirection = type === "BUY" ? "bullish" : "bearish";
  let rejectionIndex: number | null = null;

  for (let index = startIndex + 1; index <= endIndex; index += 1) {
    const candle = candles[index];
    const previous = candles[index - 1];
    const range = Math.max(candle.high - candle.low, 0.00001);
    const body = Math.abs(candle.close - candle.open);
    const bullish = type === "BUY";
    const rejection =
      bullish
        ? candle.low < sweep.price - buffer && candle.close > sweep.price && candle.close > candle.open
        : candle.high > sweep.price + buffer && candle.close < sweep.price && candle.close < candle.open;
    const strongCloseBackThroughSweep =
      body / range >= 0.55 &&
      (bullish
        ? candle.close > sweep.price && candle.close >= previous.close && candle.close > candle.open
        : candle.close < sweep.price && candle.close <= previous.close && candle.close < candle.open);

    if (rejection) {
      rejectionIndex = index;
    }

    if (rejectionIndex === null) {
      continue;
    }

    const hasDisplacement = firstMarkerInRange(pressureMarkers, rejectionIndex, index, direction) !== null;

    if (hasDisplacement || strongCloseBackThroughSweep) {
      return {
        index,
        type: rejection ? "REJECTION" : "STRONG_CLOSE",
        priceLevel: candle.close,
        rejectionIndex,
        hasStrongClose: strongCloseBackThroughSweep
      };
    }
  }

  return null;
}

function findScalpRetracement(
  candles: NormalizedCandle[],
  type: TradeDirection,
  sweepIndex: number,
  confirmationIndex: number
) {
  if (confirmationIndex < sweepIndex + 3) {
    return null;
  }

  if (type === "BUY") {
    const sweepLow = candles[sweepIndex].low;
    let peakIndex = sweepIndex + 1;

    for (let index = peakIndex + 1; index <= confirmationIndex; index += 1) {
      if (candles[index].high > candles[peakIndex].high) {
        peakIndex = index;
      }
    }

    const range = candles[peakIndex].high - sweepLow;
    if (range <= 0) return null;
    const shallow = candles[peakIndex].high - range * 0.15;
    const deep = candles[peakIndex].high - range * 0.8;

    for (let index = peakIndex + 1; index <= confirmationIndex; index += 1) {
      if (candles[index].low <= shallow && candles[index].low >= deep) {
        return index;
      }
    }
  } else {
    const sweepHigh = candles[sweepIndex].high;
    let troughIndex = sweepIndex + 1;

    for (let index = troughIndex + 1; index <= confirmationIndex; index += 1) {
      if (candles[index].low < candles[troughIndex].low) {
        troughIndex = index;
      }
    }

    const range = sweepHigh - candles[troughIndex].low;
    if (range <= 0) return null;
    const shallow = candles[troughIndex].low + range * 0.15;
    const deep = candles[troughIndex].low + range * 0.8;

    for (let index = troughIndex + 1; index <= confirmationIndex; index += 1) {
      if (candles[index].high >= shallow && candles[index].high <= deep) {
        return index;
      }
    }
  }

  return null;
}

function calculateScalpRisk(
  candles: NormalizedCandle[],
  type: TradeDirection,
  referenceIndex: number,
  structureIndex: number,
  confirmationIndex: number,
  atr: number,
  maxStopAtrMultiplier: number,
  model: Exclude<EntryModel, "STRICT_SMC">
): { stopLoss: number; stopDistance: number; stopMethod: StopMethod } | null {
  const entry = candles[confirmationIndex].close;
  const buffer = atr * 0.1;
  const recent = candles.slice(Math.max(0, confirmationIndex - 5), confirmationIndex + 1);
  const reference = candles[referenceIndex];
  const structure = candles[structureIndex];
  const options: Array<{ stopLoss: number; stopMethod: StopMethod }> =
    type === "BUY"
      ? [
          { stopLoss: Math.min(reference.low, structure.low) - buffer, stopMethod: model === "CONTINUATION_SCALP" ? "CONTINUATION_STRUCTURE" : "SWEEP_REJECTION" },
          { stopLoss: Math.min(...recent.map((candle) => candle.low)) - buffer, stopMethod: model === "CONTINUATION_SCALP" ? "CONTINUATION_PULLBACK" : "RECENT_SWING" },
          { stopLoss: reference.low - buffer, stopMethod: model === "CONTINUATION_SCALP" ? "CONTINUATION_STRUCTURE" : "SWEEP_EXTREME" }
        ]
      : [
          { stopLoss: Math.max(reference.high, structure.high) + buffer, stopMethod: model === "CONTINUATION_SCALP" ? "CONTINUATION_STRUCTURE" : "SWEEP_REJECTION" },
          { stopLoss: Math.max(...recent.map((candle) => candle.high)) + buffer, stopMethod: model === "CONTINUATION_SCALP" ? "CONTINUATION_PULLBACK" : "RECENT_SWING" },
          { stopLoss: reference.high + buffer, stopMethod: model === "CONTINUATION_SCALP" ? "CONTINUATION_STRUCTURE" : "SWEEP_EXTREME" }
        ];

  const valid = options
    .map((option) => ({
      ...option,
      stopDistance: type === "BUY" ? entry - option.stopLoss : option.stopLoss - entry
    }))
    .filter((option) => option.stopDistance > 0 && option.stopDistance <= maxStopAtrMultiplier * atr)
    .sort((a, b) => a.stopDistance - b.stopDistance);

  return valid[0] ?? null;
}

function validateScalpContext(
  type: TradeDirection,
  mode: ScalpMode,
  context: StrategyContextResult,
  model: EntryModel
): { allowed: boolean; reason: string; bonusConditions?: number } {
  const oppositeBias = type === "BUY" ? "BEARISH" : "BULLISH";
  const neededSetup = type === "BUY" ? "BULLISH_SETUP" : "BEARISH_SETUP";
  const readiness = type === "BUY" ? context.readiness.longContextReadinessScore : context.readiness.shortContextReadinessScore;

  if (context.htf.bias === oppositeBias) {
    return { allowed: false, reason: "HTF opposite direction blocks entry." };
  }

  if (mode === "NORMAL_SCALP" && (context.htf.bias === "NEUTRAL" || context.htf.bias === "WEAK_CONTEXT") && readiness < 60) {
    return { allowed: false, reason: "Normal mode requires stronger ITF/LTF context when HTF is neutral or weak." };
  }

  if (model === "CONTINUATION_SCALP") {
    if (context.itf.setupDirection !== neededSetup && readiness < (mode === "EASY_SCALP" ? 55 : 65)) {
      return { allowed: false, reason: "Continuation scalp needs ITF/LTF strength in the trade direction." };
    }

    return { allowed: true, reason: "Continuation scalp context allowed.", bonusConditions: context.itf.setupValid ? 1 : 0 };
  }

  if (mode === "NORMAL_SCALP" && context.itf.setupDirection !== neededSetup && readiness < 65) {
    return { allowed: false, reason: "Reversal scalp needs stronger context in Normal mode." };
  }

  return { allowed: true, reason: "Reversal scalp context allowed.", bonusConditions: context.itf.setupValid ? 1 : 0 };
}

function findRetracement(
  candles: NormalizedCandle[],
  type: TradeDirection,
  sweepIndex: number,
  displacementIndex: number,
  mssIndex: number,
  settings: StrategyModeSettings
) {
  const sweep = candles[sweepIndex];
  const mss = candles[mssIndex];

  if (type === "BUY") {
    const impulseLow = sweep.low;
    const impulseHigh = Math.max(candles[displacementIndex].high, mss.high);
    const range = impulseHigh - impulseLow;
    const shallow = impulseHigh - range * settings.retracementMin;
    const deep = impulseHigh - range * settings.retracementMax;

    for (let index = mssIndex + 1; index < Math.min(candles.length, sweepIndex + settings.maxSetupCandles + 1); index += 1) {
      if (candles[index].low <= shallow && candles[index].low >= deep) {
        return { index, zoneLow: deep, zoneHigh: shallow };
      }
    }
  } else {
    const impulseHigh = sweep.high;
    const impulseLow = Math.min(candles[displacementIndex].low, mss.low);
    const range = impulseHigh - impulseLow;
    const shallow = impulseLow + range * settings.retracementMin;
    const deep = impulseLow + range * settings.retracementMax;

    for (let index = mssIndex + 1; index < Math.min(candles.length, sweepIndex + settings.maxSetupCandles + 1); index += 1) {
      if (candles[index].high >= shallow && candles[index].high <= deep) {
        return { index, zoneLow: shallow, zoneHigh: deep };
      }
    }
  }

  return null;
}

function findConfirmation(
  candles: NormalizedCandle[],
  type: TradeDirection,
  retracementIndex: number,
  settings: StrategyModeSettings,
  mode: StrategyMode
): { index: number; type: ConfirmationType } | null {
  const end = Math.min(candles.length, retracementIndex + settings.maxSetupCandles + 1);

  for (let index = retracementIndex + 1; index < end; index += 1) {
    const candle = candles[index];
    const previous = candles[index - 1];
    const range = candle.high - candle.low;
    const body = Math.abs(candle.close - candle.open);
    const closeLocation = range > 0 ? (candle.close - candle.low) / range : 0.5;
    const bullish = type === "BUY";
    const rejection =
      bullish
        ? candle.close > candle.open && (Math.min(candle.open, candle.close) - candle.low) / Math.max(range, 0.00001) >= 0.25
        : candle.close < candle.open && (candle.high - Math.max(candle.open, candle.close)) / Math.max(range, 0.00001) >= 0.25;
    const microMss = bullish ? candle.close > previous.high : candle.close < previous.low;
    const strongClose =
      body / Math.max(range, 0.00001) >= 0.55 && (bullish ? closeLocation >= 0.7 : closeLocation <= 0.3);
    const continuation =
      bullish
        ? candle.close > previous.close && candle.close > candle.open
        : candle.close < previous.close && candle.close < candle.open;

    if (rejection) return { index, type: "REJECTION" };
    if (microMss) return { index, type: "MICRO_MSS" };
    if (mode !== "STRICT_PRO" && strongClose) return { index, type: "STRONG_CLOSE" };
    if (mode === "EASY_SCALP" && continuation) return { index, type: "CONTINUATION" };
  }

  return null;
}

function calculateRisk(
  candles: NormalizedCandle[],
  type: TradeDirection,
  sweepIndex: number,
  retracementIndex: number,
  confirmationIndex: number,
  atr: number,
  settings: StrategyModeSettings
): { stopLoss: number; stopDistance: number; stopMethod: StopMethod } | null {
  const entry = candles[confirmationIndex].close;
  const buffer = atr * 0.1;
  const recent = candles.slice(Math.max(0, confirmationIndex - 5), confirmationIndex + 1);
  const options: Array<{ stopLoss: number; stopMethod: StopMethod }> =
    type === "BUY"
      ? [
          { stopLoss: candles[sweepIndex].low - buffer, stopMethod: "SWEEP_EXTREME" },
          { stopLoss: Math.min(...recent.map((candle) => candle.low)) - buffer, stopMethod: "RECENT_SWING" },
          { stopLoss: candles[retracementIndex].low - buffer, stopMethod: "RETRACEMENT_INVALIDATION" }
        ]
      : [
          { stopLoss: candles[sweepIndex].high + buffer, stopMethod: "SWEEP_EXTREME" },
          { stopLoss: Math.max(...recent.map((candle) => candle.high)) + buffer, stopMethod: "RECENT_SWING" },
          { stopLoss: candles[retracementIndex].high + buffer, stopMethod: "RETRACEMENT_INVALIDATION" }
        ];
  const valid = options
    .map((option) => ({
      ...option,
      stopDistance: type === "BUY" ? entry - option.stopLoss : option.stopLoss - entry
    }))
    .filter((option) => option.stopDistance > 0 && option.stopDistance <= settings.maxStopAtrMultiplier * atr)
    .sort((a, b) => a.stopDistance - b.stopDistance);

  return valid[0] ?? null;
}

function chooseTakeProfit(
  type: TradeDirection,
  entry: number,
  stopDistance: number,
  minRR: number,
  context: StrategyContextResult
) {
  const fixedTarget = type === "BUY" ? entry + stopDistance * minRR : entry - stopDistance * minRR;
  const structureTargets = context.levels
    .map((level) => level.price)
    .filter((price) => (type === "BUY" ? price > entry : price < entry))
    .sort((a, b) => (type === "BUY" ? a - b : b - a));

  return structureTargets[0] ?? fixedTarget;
}

function validateContext(
  type: TradeDirection,
  mode: StrategyMode,
  context: StrategyContextResult
): { htfAllowed: boolean; itfAllowed: boolean; reason: string } {
  const neededBias = type === "BUY" ? "BULLISH" : "BEARISH";
  const oppositeBias = type === "BUY" ? "BEARISH" : "BULLISH";
  const neededSetup = type === "BUY" ? "BULLISH_SETUP" : "BEARISH_SETUP";
  const htfNeedsItfLead = context.htf.bias === "NEUTRAL" || context.htf.bias === "WEAK_CONTEXT";

  if (context.htf.bias === oppositeBias) {
    return { htfAllowed: false, itfAllowed: false, reason: "HTF opposite direction blocks entry." };
  }

  if (mode === "STRICT_PRO" && context.htf.bias !== neededBias) {
    return { htfAllowed: false, itfAllowed: false, reason: "Strict mode requires HTF alignment." };
  }

  if (mode === "STRICT_PRO" && context.itf.setupDirection !== neededSetup) {
    return { htfAllowed: true, itfAllowed: false, reason: "Strict mode requires ITF alignment." };
  }

  if (mode === "NORMAL_SCALP" && context.htf.bias === "NEUTRAL" && context.itf.score < 60) {
    return { htfAllowed: false, itfAllowed: false, reason: "Normal mode requires strong ITF/LTF when HTF is neutral." };
  }

  if (mode === "NORMAL_SCALP" && context.htf.bias === "WEAK_CONTEXT" && context.itf.score < 60) {
    return { htfAllowed: false, itfAllowed: false, reason: "Normal mode requires strong ITF/LTF when HTF context is weak." };
  }

  if (mode === "EASY_SCALP" && htfNeedsItfLead && context.itf.setupDirection !== neededSetup) {
    return { htfAllowed: true, itfAllowed: false, reason: "Easy mode requires ITF direction when HTF is neutral or weak." };
  }

  if (context.itf.setupDirection !== neededSetup && mode !== "EASY_SCALP") {
    return { htfAllowed: true, itfAllowed: false, reason: "ITF setup does not align with entry direction." };
  }

  if (mode === "STRICT_PRO" && (context.volatility.status === "LOW" || context.volatility.status === "EXTREME")) {
    return { htfAllowed: true, itfAllowed: false, reason: "Strict mode blocks poor volatility." };
  }

  if (mode === "STRICT_PRO" && !context.session.preferredForXauusd) {
    return { htfAllowed: true, itfAllowed: false, reason: "Strict mode requires preferred XAUUSD session." };
  }

  return { htfAllowed: true, itfAllowed: true, reason: "Context allowed." };
}

function scoreCandidate(
  type: TradeDirection,
  context: StrategyContextResult,
  flags: {
    sweep: boolean;
    displacement: boolean;
    mss: boolean;
    volatilityOk: boolean;
    preferredSession: boolean;
  }
) {
  const neededBias = type === "BUY" ? "BULLISH" : "BEARISH";
  const neededSetup = type === "BUY" ? "BULLISH_SETUP" : "BEARISH_SETUP";
  const goodLocation = type === "BUY" ? "DISCOUNT" : "PREMIUM";
  let score = 0;

  if (flags.sweep) score += 2;
  if (flags.displacement) score += 2;
  if (flags.mss) score += 2;
  if (context.htf.bias === neededBias) score += 2;
  if (context.itf.setupDirection === neededSetup) score += 2;
  if (context.location.zone === goodLocation) score += 1;
  if (flags.volatilityOk) score += 1;
  if (flags.preferredSession) score += 1;
  if (context.market.regime === "TRENDING_BULLISH" || context.market.regime === "TRENDING_BEARISH" || context.market.regime === "RANGING") score += 1;

  return score;
}

function adjustScoreForMode(score: number, mode: StrategyMode, context: StrategyContextResult) {
  let adjusted = score;

  if (mode === "NORMAL_SCALP" && (context.volatility.status === "LOW" || context.volatility.status === "EXTREME")) {
    adjusted -= 1;
  }

  if (
    mode === "EASY_SCALP" &&
    (context.htf.bias === "NEUTRAL" || context.htf.bias === "WEAK_CONTEXT") &&
    context.itf.setupValid
  ) {
    adjusted += 1;
  }

  return adjusted;
}

function createSignal(input: {
  type: TradeDirection;
  mode: StrategyMode;
  model: EntryModel;
  candles: NormalizedCandle[];
  context: StrategyContextResult;
  sweep: VisualMarker | null;
  displacement: VisualMarker;
  mss: VisualMarker | null;
  retracementIndex: number | null;
  confirmationIndex: number;
  confirmationType: ConfirmationType;
  entry: number;
  stopLoss: number;
  takeProfit: number;
  rr: number;
  score: number;
  stopMethod: StopMethod;
  modelRejectedReason: string | null;
  conditionsPassed: number;
  sequence: EntrySignal["sequence"];
}): EntrySignal {
  const candle = input.candles[input.confirmationIndex];
  const signalAnchorTimestamp = input.sweep?.timestamp ?? input.displacement.timestamp;

  return {
    id: `${input.type}-${input.mode}-${candle.timestamp}-${signalAnchorTimestamp}`,
    type: input.type,
    label: input.type,
    strategy: "SMC",
    model: input.model,
    confirmed: true,
    time: candle.closeTime,
    price: candle.close,
    entry: round(input.entry),
    entryPrice: round(input.entry),
    stopLoss: round(input.stopLoss),
    takeProfit: round(input.takeProfit),
    rr: round(input.rr),
    score: input.score,
    mode: input.mode,
    htfBias: input.context.htf.bias,
    itfSetup: input.context.itf.setupDirection,
    reason: `${input.model} approved after all required conditions passed.`,
    sequence: input.sequence,
    debug: {
      modelChecked: input.model,
      modelApproved: input.model,
      modelRejectedReason: input.modelRejectedReason,
      conditionsPassed: input.conditionsPassed,
      rr: round(input.rr),
      sweepTime: input.sweep?.time ?? null,
      displacementTime: input.displacement.time,
      mssTime: input.mss?.time ?? null,
      retracementTime: input.retracementIndex === null ? null : input.candles[input.retracementIndex].time,
      confirmationTime: candle.closeTime,
      confirmationType: input.confirmationType,
      stopMethod: input.stopMethod,
      rejectionReasons: [],
      candlesUsed: input.confirmationIndex + 1,
      atr: null,
      bodyAtrRatio: null,
      bodyRatio: null,
      closeLocation: null,
      breakoutLevel: null,
      volatilityStatus: null,
      session: null
    }
  };
}

function selectBestCandidates(candidates: Candidate[], maxSignals: number) {
  const byConfirmation = new Map<string, Candidate>();

  for (const candidate of candidates.sort(compareCandidates)) {
    const key = `${candidate.type}-${candidate.confirmationIndex}`;

    if (!byConfirmation.has(key)) {
      byConfirmation.set(key, candidate);
    }
  }

  return [...byConfirmation.values()].sort(compareCandidates).slice(0, maxSignals).sort((a, b) => a.confirmationIndex - b.confirmationIndex);
}

function compareCandidates(a: Candidate, b: Candidate) {
  return (
    b.conditionsPassed - a.conditionsPassed ||
    b.score - a.score ||
    b.rr - a.rr ||
    b.confirmationIndex - a.confirmationIndex ||
    a.stopDistance - b.stopDistance
  );
}

function targetHitBeforeConfirmation(
  candles: NormalizedCandle[],
  type: TradeDirection,
  takeProfit: number,
  retracementIndex: number,
  confirmationIndex: number
) {
  return candles.slice(retracementIndex + 1, confirmationIndex).some((candle) =>
    type === "BUY" ? candle.high >= takeProfit : candle.low <= takeProfit
  );
}

function defaultContextProvider(candles: NormalizedCandle[], timeframe: Timeframe) {
  return buildStrategyContext(candles, timeframe);
}

function emptyDebug(candlesChecked: number): EntryDebugSummary {
  return {
    candlesChecked,
    strictModelChecked: 0,
    strictModelApproved: 0,
    continuationModelChecked: 0,
    continuationModelApproved: 0,
    reversalModelChecked: 0,
    reversalModelApproved: 0,
    rapidBuyCreated: 0,
    rapidSellCreated: 0,
    rapidBuyRendered: 0,
    rapidSellRendered: 0,
    rapidRejectedByHTF: 0,
    rapidRejectedByITF: 0,
    rapidRejectedByWeakDisplacement: 0,
    rapidRejectedByNoBreakout: 0,
    rapidRejectedByVolatility: 0,
    rapidRejectedByRR: 0,
    rapidRejectedByDuplicate: 0,
    rapidRejectedByNearbyHTFLevel: 0,
    modelRejectedReasons: {
      STRICT_SMC: [],
      CONTINUATION_SCALP: [],
      REVERSAL_SWEEP_SCALP: [],
      RAPID_MOMENTUM: []
    },
    htfEnoughDataTrue: 0,
    htfEnoughDataFalse: 0,
    htfWeakContextCount: 0,
    htfAllowed: 0,
    itfAllowed: 0,
    itfSetupCount: 0,
    setupFormingCount: 0,
    sweepFound: 0,
    displacementFound: 0,
    mssFound: 0,
    retracementTouched: 0,
    ltfConfirmationFound: 0,
    confirmationFound: 0,
    rrPassed: 0,
    scorePassed: 0,
    buyCreated: 0,
    sellCreated: 0,
    buySellRendered: 0,
    generatedNotRendered: 0,
    topRejectionReasons: []
  };
}

function countContextDebug(debug: EntryDebugSummary, context: StrategyContextResult) {
  if (context.htf.enoughData) {
    debug.htfEnoughDataTrue += 1;
  } else {
    debug.htfEnoughDataFalse += 1;
  }

  if (context.htf.bias === "WEAK_CONTEXT") {
    debug.htfWeakContextCount += 1;
  }

  if (context.itf.setupDirection !== "NO_SETUP") {
    debug.itfSetupCount += 1;
  }
}

function addSetupForming(
  setupForming: Map<string, SetupFormingMarker>,
  input: {
    candles: NormalizedCandle[];
    type: TradeDirection;
    sweep: VisualMarker;
    displacement: VisualMarker;
    mss: VisualMarker;
    stage: SetupFormingStage;
    reason: string;
  }
) {
  const candle = input.candles[input.mss.sourceIndex];
  const id = `SETUP_FORMING-${input.type}-${input.sweep.timestamp}-${input.displacement.timestamp}-${input.mss.timestamp}`;

  setupForming.set(id, {
    id,
    type: "SETUP_FORMING",
    direction: input.type,
    time: candle.closeTime,
    timestamp: candle.timestamp,
    price: input.type === "BUY" ? candle.low : candle.high,
    sourceIndex: input.mss.sourceIndex,
    stage: input.stage,
    reason: input.reason,
    sequence: ["LIQUIDITY_SWEEP", "DISPLACEMENT", "MSS"]
  });
}

function addReject(debug: EntryDebugSummary, reason: string, model?: EntryModel) {
  debug.topRejectionReasons = [...debug.topRejectionReasons, reason].slice(-12);

  if (model) {
    debug.modelRejectedReasons[model] = [...debug.modelRejectedReasons[model], reason].slice(-6);
  }
}

function averageRange(candles: NormalizedCandle[]) {
  if (!candles.length) return 0;
  return candles.reduce((sum, candle) => sum + (candle.high - candle.low), 0) / candles.length;
}

function round(value: number) {
  return Number(value.toFixed(5));
}
