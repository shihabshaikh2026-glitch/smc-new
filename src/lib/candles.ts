export const SUPPORTED_TIMEFRAMES = ["1m", "5m", "15m", "60m", "240m", "1D"] as const;

export type Timeframe = (typeof SUPPORTED_TIMEFRAMES)[number];

export type NormalizedCandle = {
  time: string;
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
  closeTime: string;
  timeframe: string;
};

export type NormalizationAudit = {
  rawCandlesReceived: number;
  normalizedCandles: number;
  invalidCandlesRemoved: number;
  duplicateCandlesRemoved: number;
};

export type ClosedCandleResult = {
  candles: NormalizedCandle[];
  incompleteCandlesRemoved: number;
};

export type CandleSeriesStats = {
  candleCount: number;
  closePrefix: number[];
  rangePrefix: number[];
  trueRangePrefix: number[];
};

const TIMEFRAME_MS: Record<Timeframe, number> = {
  "1m": 60_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "60m": 60 * 60_000,
  "240m": 4 * 60 * 60_000,
  "1D": 24 * 60 * 60_000
};

const TIMEFRAME_ORDER = SUPPORTED_TIMEFRAMES;
const CANDLE_STATS_CACHE = new WeakMap<NormalizedCandle[], CandleSeriesStats>();

type RawCandle = Record<string, unknown>;

export function isSupportedTimeframe(value: string): value is Timeframe {
  return SUPPORTED_TIMEFRAMES.includes(value as Timeframe);
}

export function getTimeframeMs(timeframe: string): number {
  if (!isSupportedTimeframe(timeframe)) {
    throw new Error(`Unsupported timeframe: ${timeframe}`);
  }

  return TIMEFRAME_MS[timeframe];
}

export function getCandleCloseTime(
  candle: Pick<NormalizedCandle, "timestamp">,
  timeframe: string
): string {
  return new Date(candle.timestamp + getTimeframeMs(timeframe)).toISOString();
}

export function getCandleSeriesStats(candles: NormalizedCandle[]): CandleSeriesStats {
  const cached = CANDLE_STATS_CACHE.get(candles);

  if (cached) {
    return cached;
  }

  const closePrefix: number[] = [0];
  const rangePrefix: number[] = [0];
  const trueRangePrefix: number[] = [0];

  for (let index = 0; index < candles.length; index += 1) {
    const candle = candles[index];
    const previous = candles[index - 1];
    const range = candle.high - candle.low;
    const trueRange =
      index === 0
        ? 0
        : Math.max(
            range,
            Math.abs(candle.high - previous.close),
            Math.abs(candle.low - previous.close)
          );

    closePrefix.push(closePrefix[index] + candle.close);
    rangePrefix.push(rangePrefix[index] + range);
    trueRangePrefix.push(trueRangePrefix[index] + trueRange);
  }

  const stats = {
    candleCount: candles.length,
    closePrefix,
    rangePrefix,
    trueRangePrefix
  };

  CANDLE_STATS_CACHE.set(candles, stats);
  return stats;
}

export function getAverageClose(
  candles: NormalizedCandle[],
  startIndex = 0,
  endIndex = candles.length
) {
  const stats = getCandleSeriesStats(candles);
  const start = clampWindow(startIndex, 0, stats.candleCount);
  const end = clampWindow(endIndex, start, stats.candleCount);

  if (end <= start) {
    return 0;
  }

  return (stats.closePrefix[end] - stats.closePrefix[start]) / (end - start);
}

export function getAverageRange(
  candles: NormalizedCandle[],
  startIndex = 0,
  endIndex = candles.length
) {
  const stats = getCandleSeriesStats(candles);
  const start = clampWindow(startIndex, 0, stats.candleCount);
  const end = clampWindow(endIndex, start, stats.candleCount);

  if (end <= start) {
    return 0;
  }

  return (stats.rangePrefix[end] - stats.rangePrefix[start]) / (end - start);
}

export function isCandleClosed(
  candle: Pick<NormalizedCandle, "timestamp">,
  timeframe: string,
  now: Date = new Date()
): boolean {
  return candle.timestamp + getTimeframeMs(timeframe) <= now.getTime();
}

export function filterClosedCandles(
  candles: NormalizedCandle[],
  timeframe: string,
  now: Date = new Date()
): ClosedCandleResult {
  const closed = candles.filter((candle) => isCandleClosed(candle, timeframe, now));

  return {
    candles: closed,
    incompleteCandlesRemoved: candles.length - closed.length
  };
}

export function normalizeFinageCandles(
  rawCandles: unknown,
  timeframe: Timeframe
): {
  candles: NormalizedCandle[];
  audit: NormalizationAudit;
} {
  const rows = extractRawCandles(rawCandles);
  let invalidCandlesRemoved = 0;

  const parsed = rows.reduce<NormalizedCandle[]>((candles, row) => {
    const timestamp = parseTimestamp(
      pickFirst(row, ["timestamp", "t", "time", "date", "datetime", "startTime"])
    );
    const open = parseFiniteNumber(pickFirst(row, ["open", "o"]));
    const high = parseFiniteNumber(pickFirst(row, ["high", "h"]));
    const low = parseFiniteNumber(pickFirst(row, ["low", "l"]));
    const close = parseFiniteNumber(pickFirst(row, ["close", "c"]));
    const volume = parseNullableNumber(pickFirst(row, ["volume", "v"]));

    const valid =
      timestamp !== null &&
      open !== null &&
      high !== null &&
      low !== null &&
      close !== null &&
      high >= Math.max(open, close, low) &&
      low <= Math.min(open, close, high);

    if (!valid) {
      invalidCandlesRemoved += 1;
      return candles;
    }

    candles.push({
      time: new Date(timestamp).toISOString(),
      timestamp,
      open,
      high,
      low,
      close,
      volume,
      closeTime: getCandleCloseTime({ timestamp }, timeframe),
      timeframe
    });

    return candles;
  }, []);

  parsed.sort((a, b) => a.timestamp - b.timestamp);

  const seen = new Set<number>();
  const deduped: NormalizedCandle[] = [];

  for (const candle of parsed) {
    if (seen.has(candle.timestamp)) {
      continue;
    }

    seen.add(candle.timestamp);
    deduped.push(candle);
  }

  const duplicateCandlesRemoved = parsed.length - deduped.length;

  return {
    candles: deduped,
    audit: {
      rawCandlesReceived: rows.length,
      normalizedCandles: deduped.length,
      invalidCandlesRemoved,
      duplicateCandlesRemoved
    }
  };
}

export function aggregateCandles(
  candles: NormalizedCandle[],
  targetTimeframe: Timeframe
): NormalizedCandle[] {
  if (candles.length === 0) {
    return [];
  }

  const sourceTimeframe = candles[0]?.timeframe;

  if (!isSupportedTimeframe(sourceTimeframe)) {
    throw new Error(`Unsupported source timeframe: ${sourceTimeframe}`);
  }

  const sourceMs = getTimeframeMs(sourceTimeframe);
  const targetMs = getTimeframeMs(targetTimeframe);

  if (targetMs <= sourceMs || targetMs % sourceMs !== 0) {
    throw new Error(`Cannot aggregate ${sourceTimeframe} candles into ${targetTimeframe}`);
  }

  const expectedCount = targetMs / sourceMs;
  const sorted = [...candles].sort((a, b) => a.timestamp - b.timestamp);
  const buckets = new Map<number, NormalizedCandle[]>();

  for (const candle of sorted) {
    const bucketStart = Math.floor(candle.timestamp / targetMs) * targetMs;
    const bucket = buckets.get(bucketStart);

    if (bucket) {
      bucket.push(candle);
    } else {
      buckets.set(bucketStart, [candle]);
    }
  }

  const aggregated: NormalizedCandle[] = [];

  for (const [bucketStart, bucketCandles] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
    bucketCandles.sort((a, b) => a.timestamp - b.timestamp);

    if (!isCompleteBucket(bucketCandles, bucketStart, sourceMs, expectedCount)) {
      continue;
    }

    const first = bucketCandles[0];
    const last = bucketCandles[bucketCandles.length - 1];
    let high = first.high;
    let low = first.low;
    let volumeTotal = 0;
    let hasVolume = true;

    for (const candle of bucketCandles) {
      if (candle.high > high) {
        high = candle.high;
      }

      if (candle.low < low) {
        low = candle.low;
      }

      if (typeof candle.volume === "number" && Number.isFinite(candle.volume)) {
        volumeTotal += candle.volume;
      } else {
        hasVolume = false;
      }
    }

    aggregated.push({
      time: new Date(bucketStart).toISOString(),
      timestamp: bucketStart,
      open: first.open,
      high,
      low,
      close: last.close,
      volume: hasVolume ? volumeTotal : null,
      closeTime: new Date(bucketStart + targetMs).toISOString(),
      timeframe: targetTimeframe
    });
  }

  return aggregated;
}

export function getAggregateTargets(sourceTimeframe: Timeframe): Timeframe[] {
  const sourceIndex = TIMEFRAME_ORDER.indexOf(sourceTimeframe);

  return TIMEFRAME_ORDER.slice(sourceIndex + 1);
}

export function selectAuditTimeframes(sourceTimeframe: Timeframe): {
  itf: Timeframe | null;
  htf: Timeframe | null;
} {
  if (sourceTimeframe === "1m") {
    return { itf: "5m", htf: "15m" };
  }

  if (sourceTimeframe === "5m") {
    return { itf: "15m", htf: "60m" };
  }

  const targets = getAggregateTargets(sourceTimeframe);

  return {
    itf: targets[0] ?? null,
    htf: targets[targets.length - 1] ?? null
  };
}

export function analyzeDataQuality(candles: NormalizedCandle[], aggregates: NormalizedCandle[][]) {
  let duplicateCount = 0;
  let sortedCorrectly = true;
  let missingOhlc = false;
  let validCandleStructure = true;
  const seen = new Set<number>();
  let previousTimestamp = Number.NEGATIVE_INFINITY;

  for (const candle of candles) {
    if (seen.has(candle.timestamp)) {
      duplicateCount += 1;
    } else {
      seen.add(candle.timestamp);
    }

    if (candle.timestamp <= previousTimestamp) {
      sortedCorrectly = false;
    }
    previousTimestamp = candle.timestamp;

    if (
      !Number.isFinite(candle.open) ||
      !Number.isFinite(candle.high) ||
      !Number.isFinite(candle.low) ||
      !Number.isFinite(candle.close)
    ) {
      missingOhlc = true;
    }

    if (
      candle.high < Math.max(candle.open, candle.close, candle.low) ||
      candle.low > Math.min(candle.open, candle.close, candle.high)
    ) {
      validCandleStructure = false;
    }
  }

  return {
    sortedCorrectly,
    duplicateTimestamps: duplicateCount > 0,
    missingOhlc,
    validCandleStructure,
    aggregationAligned: aggregates
      .flat()
      .every((candle) => candle.timestamp % getTimeframeMs(candle.timeframe) === 0)
  };
}

function isCompleteBucket(
  bucketCandles: NormalizedCandle[],
  bucketStart: number,
  sourceMs: number,
  expectedCount: number
): boolean {
  if (bucketCandles.length !== expectedCount) {
    return false;
  }

  return bucketCandles.every(
    (candle, index) => candle.timestamp === bucketStart + index * sourceMs
  );
}

function extractRawCandles(raw: unknown): RawCandle[] {
  if (Array.isArray(raw)) {
    return raw.filter(isRecord);
  }

  if (!isRecord(raw)) {
    return [];
  }

  const candidates = [
    raw.results,
    raw.data,
    raw.candles,
    raw.bars,
    raw.response,
    raw.result
  ];

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate.filter(isRecord);
    }
  }

  return [];
}

function isRecord(value: unknown): value is RawCandle {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickFirst(row: RawCandle, keys: string[]): unknown {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null) {
      return row[key];
    }
  }

  return null;
}

function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function parseNullableNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }

  return parseFiniteNumber(value);
}

function parseTimestamp(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return normalizeEpoch(value);
  }

  if (typeof value === "string" && value.trim() !== "") {
    const numeric = Number(value);

    if (Number.isFinite(numeric)) {
      return normalizeEpoch(numeric);
    }

    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function normalizeEpoch(value: number): number {
  return value < 10_000_000_000 ? value * 1000 : value;
}

function clampWindow(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) {
    return min;
  }

  return Math.min(max, Math.max(min, Math.floor(value)));
}
