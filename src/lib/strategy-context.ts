import {
  aggregateCandles,
  getAverageClose,
  getAverageRange,
  getTimeframeMs,
  type NormalizedCandle,
  type Timeframe
} from "./candles.ts";
import {
  calculateAtr,
  confirmSwingAtIndex,
  detectVisualEvents,
  type ConfirmedSwing,
  type VisualMarker
} from "./visual-events.ts";

export type DirectionBias = "BULLISH" | "BEARISH" | "NEUTRAL" | "WEAK_CONTEXT";
export type SetupDirection = "BULLISH_SETUP" | "BEARISH_SETUP" | "NO_SETUP";
export type LocationZone = "PREMIUM" | "DISCOUNT" | "EQUILIBRIUM";
export type MarketRegime =
  | "TRENDING_BULLISH"
  | "TRENDING_BEARISH"
  | "RANGING"
  | "CHOPPY"
  | "HIGH_VOLATILITY"
  | "LOW_VOLATILITY";
export type VolatilityStatus = "LOW" | "NORMAL" | "HIGH" | "EXTREME";
export type SessionName = "Asia" | "London" | "New York" | "London/New York overlap";

export type StrategyRoles = {
  ltf: Timeframe;
  itf: Timeframe;
  htf: Timeframe;
};

export type HtfBiasContext = {
  timeframe: Timeframe;
  bias: DirectionBias;
  enoughData: boolean;
  score: number;
  confidence: number;
  reasons: string[];
  latestClosedCandleTime: string | null;
};

export type ItfSetupContext = {
  timeframe: Timeframe;
  setupDirection: SetupDirection;
  setupValid: boolean;
  score: number;
  reasons: string[];
  latestClosedCandleTime: string | null;
};

export type PremiumDiscountContext = {
  rangeHigh: number | null;
  rangeLow: number | null;
  equilibrium: number | null;
  zone: LocationZone;
  scoreImpact: number;
  reasons: string[];
};

export type ContextLevel = {
  price: number;
  timeframe: Timeframe;
  type: "SWING_HIGH" | "SWING_LOW" | "EQUAL_HIGH" | "EQUAL_LOW" | "PREVIOUS_DAY_HIGH" | "PREVIOUS_DAY_LOW" | "SESSION_HIGH" | "SESSION_LOW";
  strength: number;
  touchedCount: number;
  lastTouchedTime: string | null;
};

export type MarketRegimeContext = {
  regime: MarketRegime;
  confidence: number;
  reasons: string[];
};

export type VolatilityContext = {
  ltfAtr: number | null;
  itfAtr: number | null;
  recentAtrAverage: number | null;
  volatilityRatio: number | null;
  status: VolatilityStatus;
  easy: { minVolatilityRatio: number; maxVolatilityRatio: number };
  normal: { minVolatilityRatio: number; maxVolatilityRatio: number };
  strict: { minVolatilityRatio: number; maxVolatilityRatio: number };
};

export type SessionContext = {
  activeSession: SessionName;
  preferredForXauusd: boolean;
  startTimeUtc: string;
  endTimeUtc: string;
  sessionHigh: number | null;
  sessionLow: number | null;
};

export type ReadinessContext = {
  longContextReadinessScore: number;
  shortContextReadinessScore: number;
  longReason: string;
  shortReason: string;
};

export type StrategyContextAudit = {
  ltfCandlesAnalyzed: number;
  itfCandlesUsed: number;
  htfCandlesUsed: number;
  htfBullishCount: number;
  htfBearishCount: number;
  htfNeutralCount: number;
  htfWeakContextCount: number;
  itfBullishSetupCount: number;
  itfBearishSetupCount: number;
  itfNoSetupCount: number;
  premiumCount: number;
  discountCount: number;
  rangingCount: number;
  trendingCount: number;
  lowVolatilityCount: number;
  extremeVolatilityCount: number;
  preferredSessionCandlesCount: number;
};

export type StrategyChartOverlay = {
  levels: ContextLevel[];
  premiumDiscount: PremiumDiscountContext;
  session: SessionContext;
};

export type StrategyContextResult = {
  roles: StrategyRoles;
  htf: HtfBiasContext;
  itf: ItfSetupContext;
  location: PremiumDiscountContext;
  levels: ContextLevel[];
  market: MarketRegimeContext;
  volatility: VolatilityContext;
  session: SessionContext;
  readiness: ReadinessContext;
  audit: StrategyContextAudit;
};

const MIN_CONTEXT_CANDLES = 8;

export function getStrategyRoles(ltf: Timeframe): StrategyRoles {
  if (ltf === "1m") {
    return { ltf, itf: "5m", htf: "15m" };
  }

  if (ltf === "5m") {
    return { ltf, itf: "15m", htf: "60m" };
  }

  return { ltf, itf: "240m", htf: "1D" };
}

export function buildStrategyContext(
  ltfCandles: NormalizedCandle[],
  selectedTimeframe: Timeframe,
  options: { includeAudit?: boolean; visualMarkers?: VisualMarker[] } = {}
): StrategyContextResult {
  const roles = getStrategyRoles(selectedTimeframe);
  const mtf = buildMtfCandles(ltfCandles, roles);
  const latestLtf = ltfCandles.at(-1) ?? null;
  const asOfClose = latestLtf ? Date.parse(latestLtf.closeTime) : Number.NEGATIVE_INFINITY;
  const itfClosed = mtf.itf.filter((candle) => Date.parse(candle.closeTime) <= asOfClose);
  const htfClosed = mtf.htf.filter((candle) => Date.parse(candle.closeTime) <= asOfClose);
  const htf = detectHtfBias(htfClosed, roles.htf);
  const location = calculatePremiumDiscount(htfClosed.length >= MIN_CONTEXT_CANDLES ? htfClosed : itfClosed);
  const itf = detectItfSetup(itfClosed, roles.itf, htf.bias, location);
  const levels = detectSupportResistanceLevels(htfClosed, roles.htf).concat(
    detectSupportResistanceLevels(itfClosed, roles.itf)
  );
  const market = classifyMarketRegime(ltfCandles, htfClosed, options.visualMarkers);
  const volatility = analyzeVolatility(ltfCandles, itfClosed);
  const session = detectSessionContext(latestLtf, ltfCandles);
  const readiness = calculateReadiness(htf, itf, location, market, volatility, session);
  const audit = options.includeAudit
    ? buildStrategyContextAudit(ltfCandles, roles)
    : emptyAudit(ltfCandles.length, itfClosed.length, htfClosed.length);

  return {
    roles,
    htf,
    itf,
    location,
    levels,
    market,
    volatility,
    session,
    readiness,
    audit
  };
}

export function buildMtfCandles(ltfCandles: NormalizedCandle[], roles: StrategyRoles) {
  return {
    ltf: ltfCandles,
    itf: roles.itf === roles.ltf ? ltfCandles : safeAggregate(ltfCandles, roles.itf),
    htf: roles.htf === roles.ltf ? ltfCandles : safeAggregate(ltfCandles, roles.htf)
  };
}

export function detectHtfBias(candles: NormalizedCandle[], timeframe: Timeframe): HtfBiasContext {
  if (candles.length < MIN_CONTEXT_CANDLES) {
    return {
      timeframe,
      bias: "WEAK_CONTEXT",
      enoughData: false,
      score: 0,
      confidence: 0,
      reasons: [`Only ${candles.length} closed ${timeframe} candles are available, so HTF is weak context.`],
      latestClosedCandleTime: candles.at(-1)?.closeTime ?? null
    };
  }

  const swings = getConfirmedSwings(candles, 2);
  const highs = swings.filter((swing) => swing.type === "high").slice(-2);
  const lows = swings.filter((swing) => swing.type === "low").slice(-2);
  const latest = candles.at(-1)!;
  const previous = candles.at(-2)!;
  const ma = simpleMovingAverage(candles, Math.min(20, candles.length));
  const previousMa = simpleMovingAverage(candles, Math.min(20, candles.length - 1), candles.length - 1);
  const atr = calculateAtr(candles, candles.length - 1) ?? averageRange(candles);
  const location = calculatePremiumDiscount(candles);
  let bullish = 0;
  let bearish = 0;
  const reasons: string[] = [];

  if (highs.length === 2 && highs[1].level > highs[0].level && lows.length === 2 && lows[1].level > lows[0].level) {
    bullish += 25;
    reasons.push("Recent confirmed swings show higher highs and higher lows.");
  }

  if (highs.length === 2 && highs[1].level < highs[0].level && lows.length === 2 && lows[1].level < lows[0].level) {
    bearish += 25;
    reasons.push("Recent confirmed swings show lower highs and lower lows.");
  }

  if (ma !== null && latest.close > ma) {
    bullish += 15;
    reasons.push("Price is above moving average.");
  } else if (ma !== null && latest.close < ma) {
    bearish += 15;
    reasons.push("Price is below moving average.");
  }

  if (ma !== null && previousMa !== null && ma > previousMa) {
    bullish += 10;
    reasons.push("Moving average slope is rising.");
  } else if (ma !== null && previousMa !== null && ma < previousMa) {
    bearish += 10;
    reasons.push("Moving average slope is falling.");
  }

  const body = latest.close - latest.open;

  if (Math.abs(body) > atr * 0.8) {
    if (body > 0) {
      bullish += 15;
      reasons.push("Recent HTF displacement is bullish.");
    } else {
      bearish += 15;
      reasons.push("Recent HTF displacement is bearish.");
    }
  }

  if (location.zone === "DISCOUNT") {
    bullish += 10;
    reasons.push("Current price is in HTF discount.");
  }

  if (location.zone === "PREMIUM") {
    bearish += 10;
    reasons.push("Current price is in HTF premium.");
  }

  const reactedFromLow = lows.at(-1) && previous.low <= lows.at(-1)!.level + atr * 0.3 && latest.close > latest.open;
  const reactedFromHigh = highs.at(-1) && previous.high >= highs.at(-1)!.level - atr * 0.3 && latest.close < latest.open;

  if (reactedFromLow) {
    bullish += 10;
    reasons.push("Recent candle reacted from confirmed HTF support.");
  }

  if (reactedFromHigh) {
    bearish += 10;
    reasons.push("Recent candle reacted from confirmed HTF resistance.");
  }

  const score = Math.min(100, Math.max(bullish, bearish));
  const bias: DirectionBias = Math.abs(bullish - bearish) < 15 ? "NEUTRAL" : bullish > bearish ? "BULLISH" : "BEARISH";

  if (bias === "NEUTRAL") {
    reasons.push("Bullish and bearish HTF factors are mixed.");
  }

  return {
    timeframe,
    bias,
    enoughData: true,
    score: bias === "NEUTRAL" ? Math.min(55, score) : score,
    confidence: Math.min(100, Math.abs(bullish - bearish) + 35),
    reasons,
    latestClosedCandleTime: latest.closeTime
  };
}

export function detectItfSetup(
  candles: NormalizedCandle[],
  timeframe: Timeframe,
  htfBias: DirectionBias,
  location = calculatePremiumDiscount(candles)
): ItfSetupContext {
  if (candles.length < MIN_CONTEXT_CANDLES) {
    return {
      timeframe,
      setupDirection: "NO_SETUP",
      setupValid: false,
      score: 0,
      reasons: ["Insufficient closed ITF candles for setup context."],
      latestClosedCandleTime: candles.at(-1)?.closeTime ?? null
    };
  }

  const events = detectVisualEvents(candles);
  const recent = events.markers.filter((marker) => marker.sourceIndex >= candles.length - 8);
  let bullish = 0;
  let bearish = 0;
  const reasons: string[] = [];

  for (const marker of recent) {
    if (marker.type === "SSL" || marker.type === "BUYERS" || (marker.type === "MOMENTUM" && marker.direction === "bullish") || (marker.type === "STRUCTURE" && marker.direction === "bullish")) {
      bullish += marker.type === "STRUCTURE" ? 18 : 14;
      reasons.push(`ITF ${marker.type} supports bullish setup context.`);
    }

    if (marker.type === "BSL" || marker.type === "SELLERS" || (marker.type === "MOMENTUM" && marker.direction === "bearish") || (marker.type === "STRUCTURE" && marker.direction === "bearish")) {
      bearish += marker.type === "STRUCTURE" ? 18 : 14;
      reasons.push(`ITF ${marker.type} supports bearish setup context.`);
    }
  }

  if (location.zone === "DISCOUNT") {
    bullish += 10;
    reasons.push("ITF/HTF dealing range favors bullish context from discount.");
  }

  if (location.zone === "PREMIUM") {
    bearish += 10;
    reasons.push("ITF/HTF dealing range favors bearish context from premium.");
  }

  if (htfBias === "BULLISH") {
    bullish += 12;
    bearish = Math.max(0, bearish - 12);
    reasons.push("HTF bullish bias improves bullish ITF quality.");
  }

  if (htfBias === "BEARISH") {
    bearish += 12;
    bullish = Math.max(0, bullish - 12);
    reasons.push("HTF bearish bias improves bearish ITF quality.");
  }

  const score = Math.min(100, Math.max(bullish, bearish));
  const setupDirection: SetupDirection =
    score < 35 || Math.abs(bullish - bearish) < 8
      ? "NO_SETUP"
      : bullish > bearish
        ? "BULLISH_SETUP"
        : "BEARISH_SETUP";

  if (setupDirection === "NO_SETUP") {
    reasons.push("No clear ITF setup condition is active.");
  }

  return {
    timeframe,
    setupDirection,
    setupValid: setupDirection !== "NO_SETUP" && score >= 45,
    score,
    reasons,
    latestClosedCandleTime: candles.at(-1)?.closeTime ?? null
  };
}

export function calculatePremiumDiscount(candles: NormalizedCandle[]): PremiumDiscountContext {
  if (candles.length < 2) {
    return {
      rangeHigh: null,
      rangeLow: null,
      equilibrium: null,
      zone: "EQUILIBRIUM",
      scoreImpact: 0,
      reasons: ["Insufficient candles to build dealing range."]
    };
  }

  const swings = getConfirmedSwings(candles, 2);
  const high = swings.filter((swing) => swing.type === "high").at(-1)?.level ?? recentExtreme(candles, "high");
  const low = swings.filter((swing) => swing.type === "low").at(-1)?.level ?? recentExtreme(candles, "low");
  const rangeHigh = Math.max(high, low);
  const rangeLow = Math.min(high, low);
  const equilibrium = (rangeHigh + rangeLow) / 2;
  const latestClose = candles.at(-1)!.close;
  const range = rangeHigh - rangeLow;
  const neutralBand = range * 0.1;
  const zone: LocationZone =
    Math.abs(latestClose - equilibrium) <= neutralBand
      ? "EQUILIBRIUM"
      : latestClose < equilibrium
        ? "DISCOUNT"
        : "PREMIUM";

  return {
    rangeHigh,
    rangeLow,
    equilibrium,
    zone,
    scoreImpact: zone === "EQUILIBRIUM" ? 0 : 10,
    reasons: [`Current price is in ${zone.toLowerCase()} relative to the active dealing range.`]
  };
}

export function detectSupportResistanceLevels(
  candles: NormalizedCandle[],
  timeframe: Timeframe
): ContextLevel[] {
  if (candles.length < 4) {
    return [];
  }

  const atr = calculateAtr(candles, candles.length - 1) ?? averageRange(candles);
  const tolerance = atr * 0.15;
  const levels: ContextLevel[] = [];

  for (const swing of getConfirmedSwings(candles, 2).slice(-8)) {
    levels.push(levelFromSwing(candles, swing, timeframe, tolerance));
  }

  levels.push(...detectEqualLevels(candles, timeframe, tolerance));
  levels.push(...detectPreviousDayLevels(candles, timeframe));

  return mergeNearbyLevels(levels, tolerance).slice(-16);
}

export function classifyMarketRegime(
  ltfCandles: NormalizedCandle[],
  htfCandles: NormalizedCandle[] = ltfCandles,
  visualMarkers?: VisualMarker[]
): MarketRegimeContext {
  if (ltfCandles.length < MIN_CONTEXT_CANDLES) {
    return { regime: "CHOPPY", confidence: 30, reasons: ["Insufficient candles for regime classification."] };
  }

  const atr = calculateAtr(ltfCandles, ltfCandles.length - 1) ?? averageRange(ltfCandles);
  const avgRange = averageRange(ltfCandles, Math.min(20, ltfCandles.length));
  const ratio = avgRange > 0 ? atr / avgRange : 1;
  const first = htfCandles.at(-Math.min(10, htfCandles.length)) ?? ltfCandles.at(-Math.min(20, ltfCandles.length))!;
  const latest = htfCandles.at(-1) ?? ltfCandles.at(-1)!;
  const directionalMove = latest.close - first.close;
  const path = averageRange(ltfCandles, Math.min(20, ltfCandles.length)) * Math.min(20, ltfCandles.length);
  const efficiency = path > 0 ? Math.abs(directionalMove) / path : 0;
  const ma = simpleMovingAverage(ltfCandles, Math.min(20, ltfCandles.length));
  const prevMa = simpleMovingAverage(ltfCandles, Math.min(20, ltfCandles.length - 1), ltfCandles.length - 1);
  const slope = ma !== null && prevMa !== null ? ma - prevMa : 0;
  const impulses = visualMarkers
    ? visualMarkers.filter(
        (marker) =>
          marker.sourceIndex >= Math.max(0, ltfCandles.length - 30) &&
          (marker.type === "BUYERS" || marker.type === "SELLERS")
      ).length
    : detectVisualEvents(ltfCandles.slice(-30)).markers.filter(
        (marker) => marker.type === "BUYERS" || marker.type === "SELLERS"
      ).length;
  const reasons: string[] = [];

  if (ratio > 1.8 || impulses >= 5) {
    reasons.push("ATR expansion or frequent impulses show high volatility.");
    return { regime: "HIGH_VOLATILITY", confidence: 75, reasons };
  }

  if (ratio < 0.55) {
    reasons.push("ATR is compressed relative to recent average range.");
    return { regime: "LOW_VOLATILITY", confidence: 70, reasons };
  }

  if (efficiency > 0.18 && slope > 0) {
    reasons.push("Directional movement and MA slope favor bullish trend.");
    return { regime: "TRENDING_BULLISH", confidence: 70, reasons };
  }

  if (efficiency > 0.18 && slope < 0) {
    reasons.push("Directional movement and MA slope favor bearish trend.");
    return { regime: "TRENDING_BEARISH", confidence: 70, reasons };
  }

  if (efficiency < 0.08) {
    reasons.push("Directional movement is inefficient against total range.");
    return { regime: "CHOPPY", confidence: 60, reasons };
  }

  reasons.push("Price is rotating without strong directional expansion.");
  return { regime: "RANGING", confidence: 60, reasons };
}

export function analyzeVolatility(
  ltfCandles: NormalizedCandle[],
  itfCandles: NormalizedCandle[]
): VolatilityContext {
  const ltfAtr = ltfCandles.length > 1 ? calculateAtr(ltfCandles, ltfCandles.length - 1) : null;
  const itfAtr = itfCandles.length > 1 ? calculateAtr(itfCandles, itfCandles.length - 1) : null;
  const atrSeries: number[] = [];
  for (let index = Math.max(1, ltfCandles.length - 20); index < ltfCandles.length; index += 1) {
    const atr = calculateAtr(ltfCandles, index);

    if (atr !== null) {
      atrSeries.push(atr);
    }
  }
  const recentAtrAverage = atrSeries.length
    ? atrSeries.reduce((sum, value) => sum + value, 0) / atrSeries.length
    : null;
  const volatilityRatio = ltfAtr && recentAtrAverage ? ltfAtr / recentAtrAverage : null;
  const status: VolatilityStatus =
    volatilityRatio === null
      ? "NORMAL"
      : volatilityRatio < 0.7
        ? "LOW"
        : volatilityRatio <= 1.4
          ? "NORMAL"
          : volatilityRatio <= 2.2
            ? "HIGH"
            : "EXTREME";

  return {
    ltfAtr: round(ltfAtr),
    itfAtr: round(itfAtr),
    recentAtrAverage: round(recentAtrAverage),
    volatilityRatio: round(volatilityRatio),
    status,
    easy: { minVolatilityRatio: 0.5, maxVolatilityRatio: 2.8 },
    normal: { minVolatilityRatio: 0.7, maxVolatilityRatio: 2.2 },
    strict: { minVolatilityRatio: 0.8, maxVolatilityRatio: 1.8 }
  };
}

export function detectSessionContext(
  candle: NormalizedCandle | null,
  candles: NormalizedCandle[]
): SessionContext {
  const timestamp = candle?.timestamp ?? Date.now();
  const date = new Date(timestamp);
  const hour = date.getUTCHours();
  const minute = date.getUTCMinutes();
  const decimalHour = hour + minute / 60;
  const session =
    decimalHour >= 13 && decimalHour < 16
      ? sessionSpec("London/New York overlap")
      : decimalHour >= 7 && decimalHour < 13
        ? sessionSpec("London")
        : decimalHour >= 13 && decimalHour < 21
          ? sessionSpec("New York")
          : sessionSpec("Asia");
  const sessionCandles = candles.filter((item) => isInCurrentSession(item.timestamp, timestamp, session.startHour, session.endHour));

  return {
    activeSession: session.name,
    preferredForXauusd: session.name !== "Asia",
    startTimeUtc: hourLabel(session.startHour),
    endTimeUtc: hourLabel(session.endHour),
    sessionHigh: sessionCandles.length ? Math.max(...sessionCandles.map((item) => item.high)) : null,
    sessionLow: sessionCandles.length ? Math.min(...sessionCandles.map((item) => item.low)) : null
  };
}

export function buildStrategyContextAudit(
  ltfCandles: NormalizedCandle[],
  roles: StrategyRoles
): StrategyContextAudit {
  const mtf = buildMtfCandles(ltfCandles, roles);
  const audit = emptyAudit(ltfCandles.length, mtf.itf.length, mtf.htf.length);
  const maxAuditCandles = 400;
  const auditedCandles = ltfCandles.slice(-maxAuditCandles);

  audit.ltfCandlesAnalyzed = ltfCandles.length;

  for (const candle of auditedCandles) {
    const close = Date.parse(candle.closeTime);
    const itf = mtf.itf.filter((item) => Date.parse(item.closeTime) <= close);
    const htf = mtf.htf.filter((item) => Date.parse(item.closeTime) <= close);
    const htfBias = detectHtfBias(htf, roles.htf);
    const location = calculatePremiumDiscount(htf.length >= MIN_CONTEXT_CANDLES ? htf : itf);
    const itfSetup = detectItfSetup(itf, roles.itf, htfBias.bias, location);
    const regime = classifyMarketRegime(ltfCandles.filter((item) => item.timestamp <= candle.timestamp), htf);
    const volatility = analyzeVolatility(ltfCandles.filter((item) => item.timestamp <= candle.timestamp), itf);
    const session = detectSessionContext(candle, ltfCandles);

    if (htfBias.bias === "BULLISH") audit.htfBullishCount += 1;
    if (htfBias.bias === "BEARISH") audit.htfBearishCount += 1;
    if (htfBias.bias === "NEUTRAL") audit.htfNeutralCount += 1;
    if (htfBias.bias === "WEAK_CONTEXT") audit.htfWeakContextCount += 1;
    if (itfSetup.setupDirection === "BULLISH_SETUP") audit.itfBullishSetupCount += 1;
    if (itfSetup.setupDirection === "BEARISH_SETUP") audit.itfBearishSetupCount += 1;
    if (itfSetup.setupDirection === "NO_SETUP") audit.itfNoSetupCount += 1;
    if (location.zone === "PREMIUM") audit.premiumCount += 1;
    if (location.zone === "DISCOUNT") audit.discountCount += 1;
    if (regime.regime === "RANGING") audit.rangingCount += 1;
    if (regime.regime === "TRENDING_BULLISH" || regime.regime === "TRENDING_BEARISH") audit.trendingCount += 1;
    if (volatility.status === "LOW") audit.lowVolatilityCount += 1;
    if (volatility.status === "EXTREME") audit.extremeVolatilityCount += 1;
    if (session.preferredForXauusd) audit.preferredSessionCandlesCount += 1;
  }

  return audit;
}

function calculateReadiness(
  htf: HtfBiasContext,
  itf: ItfSetupContext,
  location: PremiumDiscountContext,
  market: MarketRegimeContext,
  volatility: VolatilityContext,
  session: SessionContext
): ReadinessContext {
  let long = 0;
  let short = 0;
  const longReasons: string[] = [];
  const shortReasons: string[] = [];

  if (htf.bias === "BULLISH") {
    long += 30;
    longReasons.push("HTF bias supports long context.");
  } else if (htf.bias === "BEARISH") {
    short += 30;
    shortReasons.push("HTF bias supports short context.");
  }

  if (itf.setupDirection === "BULLISH_SETUP") {
    long += itf.setupValid ? 25 : 15;
    longReasons.push("ITF has bullish setup context.");
  }

  if (itf.setupDirection === "BEARISH_SETUP") {
    short += itf.setupValid ? 25 : 15;
    shortReasons.push("ITF has bearish setup context.");
  }

  if (location.zone === "DISCOUNT") {
    long += 15;
    longReasons.push("Price is in discount.");
  }

  if (location.zone === "PREMIUM") {
    short += 15;
    shortReasons.push("Price is in premium.");
  }

  if (market.regime === "TRENDING_BULLISH") long += 10;
  if (market.regime === "TRENDING_BEARISH") short += 10;
  if (volatility.status === "NORMAL" || volatility.status === "HIGH") {
    long += 5;
    short += 5;
  }
  if (session.preferredForXauusd) {
    long += 5;
    short += 5;
  }

  return {
    longContextReadinessScore: Math.min(100, long),
    shortContextReadinessScore: Math.min(100, short),
    longReason: longReasons.length ? longReasons.join(" ") : "Long context is not preferred yet.",
    shortReason: shortReasons.length ? shortReasons.join(" ") : "Short context is not preferred yet."
  };
}

function getConfirmedSwings(candles: NormalizedCandle[], lookback: number): ConfirmedSwing[] {
  const swings: ConfirmedSwing[] = [];

  for (let index = 0; index < candles.length; index += 1) {
    const swing = confirmSwingAtIndex(candles, index, lookback);

    if (swing) {
      swings.push(swing);
    }
  }

  return swings;
}

function levelFromSwing(
  candles: NormalizedCandle[],
  swing: ConfirmedSwing,
  timeframe: Timeframe,
  tolerance: number
): ContextLevel {
  let touchedCount = 0;
  let lastTouchedTime: string | null = null;

  for (const candle of candles) {
    const touched =
      swing.type === "high"
        ? Math.abs(candle.high - swing.level) <= tolerance
        : Math.abs(candle.low - swing.level) <= tolerance;

    if (touched) {
      touchedCount += 1;
      lastTouchedTime = candle.time;
    }
  }

  return {
    price: swing.level,
    timeframe,
    type: swing.type === "high" ? "SWING_HIGH" : "SWING_LOW",
    strength: Math.min(100, 40 + touchedCount * 10),
    touchedCount,
    lastTouchedTime
  };
}

function detectEqualLevels(
  candles: NormalizedCandle[],
  timeframe: Timeframe,
  tolerance: number
): ContextLevel[] {
  const recent = candles.slice(-30);
  const levels: ContextLevel[] = [];

  for (const side of ["high", "low"] as const) {
    const buckets = new Map<number, NormalizedCandle[]>();

    for (const candle of recent) {
      const price = side === "high" ? candle.high : candle.low;
      const bucket = Math.round(price / tolerance) * tolerance;
      buckets.set(bucket, [...(buckets.get(bucket) ?? []), candle]);
    }

    for (const [price, bucketCandles] of buckets) {
      if (bucketCandles.length >= 2) {
        levels.push({
          price,
          timeframe,
          type: side === "high" ? "EQUAL_HIGH" : "EQUAL_LOW",
          strength: Math.min(100, 35 + bucketCandles.length * 10),
          touchedCount: bucketCandles.length,
          lastTouchedTime: bucketCandles.at(-1)?.time ?? null
        });
      }
    }
  }

  return levels;
}

function detectPreviousDayLevels(candles: NormalizedCandle[], timeframe: Timeframe): ContextLevel[] {
  const latest = candles.at(-1);

  if (!latest) {
    return [];
  }

  const latestDate = new Date(latest.timestamp).toISOString().slice(0, 10);
  let previousDate: string | null = null;
  const previousDay: NormalizedCandle[] = [];

  for (const candle of candles) {
    const candleDate = new Date(candle.timestamp).toISOString().slice(0, 10);

    if (candleDate < latestDate) {
      if (previousDate !== candleDate) {
        previousDate = candleDate;
        previousDay.length = 0;
      }

      previousDay.push(candle);
    }
  }

  if (!previousDay.length) {
    return [];
  }

  return [
    {
      price: Math.max(...previousDay.map((candle) => candle.high)),
      timeframe,
      type: "PREVIOUS_DAY_HIGH",
      strength: 70,
      touchedCount: 1,
      lastTouchedTime: previousDay.at(-1)?.time ?? null
    },
    {
      price: Math.min(...previousDay.map((candle) => candle.low)),
      timeframe,
      type: "PREVIOUS_DAY_LOW",
      strength: 70,
      touchedCount: 1,
      lastTouchedTime: previousDay.at(-1)?.time ?? null
    }
  ];
}

function mergeNearbyLevels(levels: ContextLevel[], tolerance: number): ContextLevel[] {
  const sorted = [...levels].sort((a, b) => a.price - b.price);
  const merged: ContextLevel[] = [];

  for (const level of sorted) {
    const current = merged.at(-1);

    if (current && Math.abs(current.price - level.price) <= tolerance && current.type === level.type) {
      current.strength = Math.max(current.strength, level.strength);
      current.touchedCount += level.touchedCount;
      current.lastTouchedTime = level.lastTouchedTime ?? current.lastTouchedTime;
    } else {
      merged.push({ ...level });
    }
  }

  return merged;
}

function simpleMovingAverage(
  candles: NormalizedCandle[],
  period: number,
  endIndex = candles.length
): number | null {
  if (period <= 0 || endIndex < period) {
    return null;
  }

  return getAverageClose(candles, endIndex - period, endIndex);
}

function averageRange(candles: NormalizedCandle[], period = candles.length, endIndex = candles.length) {
  if (!candles.length || period <= 0 || endIndex <= 0) {
    return 0;
  }

  const startIndex = Math.max(0, endIndex - period);
  return getAverageRange(candles, startIndex, endIndex);
}

function recentExtreme(candles: NormalizedCandle[], side: "high" | "low", period = 20) {
  const window = Math.min(period, candles.length);
  let extreme = side === "high" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;

  for (let index = candles.length - window; index < candles.length; index += 1) {
    const candle = candles[index];

    if (side === "high" && candle.high > extreme) {
      extreme = candle.high;
    }

    if (side === "low" && candle.low < extreme) {
      extreme = candle.low;
    }
  }

  return extreme;
}

function safeAggregate(candles: NormalizedCandle[], timeframe: Timeframe) {
  try {
    return aggregateCandles(candles, timeframe);
  } catch {
    return [];
  }
}

function sessionSpec(name: SessionName) {
  if (name === "London") return { name, startHour: 7, endHour: 13 };
  if (name === "New York") return { name, startHour: 13, endHour: 21 };
  if (name === "London/New York overlap") return { name, startHour: 13, endHour: 16 };
  return { name, startHour: 0, endHour: 7 };
}

function isInCurrentSession(timestamp: number, currentTimestamp: number, startHour: number, endHour: number) {
  const date = new Date(currentTimestamp).toISOString().slice(0, 10);
  const candleDate = new Date(timestamp).toISOString().slice(0, 10);

  if (date !== candleDate) {
    return false;
  }

  const hour = new Date(timestamp).getUTCHours();
  return hour >= startHour && hour < endHour;
}

function hourLabel(hour: number) {
  return `${String(hour).padStart(2, "0")}:00 UTC`;
}

function emptyAudit(
  ltfCandlesAnalyzed: number,
  itfCandlesUsed: number,
  htfCandlesUsed: number
): StrategyContextAudit {
  return {
    ltfCandlesAnalyzed,
    itfCandlesUsed,
    htfCandlesUsed,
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
  };
}

function round(value: number | null) {
  return value === null ? null : Number(value.toFixed(5));
}
