import { NextResponse } from "next/server";
import {
  aggregateCandles,
  analyzeDataQuality,
  filterClosedCandles,
  getAggregateTargets,
  isSupportedTimeframe,
  normalizeFinageCandles,
  selectAuditTimeframes,
  type NormalizedCandle,
  type Timeframe
} from "@/lib/candles";
import type { CandleApiError, CandleApiSuccess } from "@/lib/api-types";

const FINAGE_INTERVALS: Partial<Record<Timeframe, string>> = {
  "1m": "1",
  "5m": "5",
  "15m": "15",
  "60m": "60"
};

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const symbol = normalizeSymbol(searchParams.get("symbol"));
    const timeframe = searchParams.get("timeframe") ?? "";
    const startDate = searchParams.get("startDate") ?? "";
    const endDate = searchParams.get("endDate") ?? "";

    const validationError = validateRequest(symbol, timeframe, startDate, endDate);

    if (validationError) {
      return errorResponse(validationError, 400);
    }

    if (!isSupportedTimeframe(timeframe) || !FINAGE_INTERVALS[timeframe]) {
      return errorResponse("Unsupported timeframe. Use 1m, 5m, 15m, or 60m.", 400);
    }

    const apiKey = process.env.FINAGE_API_KEY;

    if (!apiKey || apiKey === "your_api_key_here") {
      return errorResponse("Missing FINAGE_API_KEY. Add it to .env.local and restart the app.", 500);
    }

    const endpoint = buildFinageUrl(symbol, timeframe, startDate, endDate, apiKey);
    const finageResponse = await fetch(endpoint, {
      headers: {
        Accept: "application/json"
      },
      cache: "no-store"
    });

    if (!finageResponse.ok) {
      const body = await finageResponse.text();
      return errorResponse(
        `Finage API error (${finageResponse.status}). ${body.slice(0, 180)}`,
        finageResponse.status
      );
    }

    const payload: unknown = await finageResponse.json();
    const normalized = normalizeFinageCandles(payload, timeframe);

    if (normalized.audit.rawCandlesReceived === 0) {
      return errorResponse("Finage returned an empty candle response for this request.", 404);
    }

    const closed = filterClosedCandles(normalized.candles, timeframe);

    if (closed.candles.length === 0) {
      return errorResponse("No closed candles are available after filtering incomplete candles.", 422);
    }

    if (closed.candles.length < 2) {
      return errorResponse("Too few closed candles returned. Increase the date range.", 422);
    }

    const aggregations = buildAggregations(closed.candles, timeframe);
    const auditTimeframes = selectAuditTimeframes(timeframe);
    const itfCandles = auditTimeframes.itf ? aggregations[auditTimeframes.itf] ?? [] : [];
    const htfCandles = auditTimeframes.htf ? aggregations[auditTimeframes.htf] ?? [] : [];
    const aggregateCounts = Object.fromEntries(
      Object.entries(aggregations).map(([key, value]) => [key, value.length])
    ) as Partial<Record<Timeframe, number>>;
    const quality = analyzeDataQuality(closed.candles, Object.values(aggregations));

    const response: CandleApiSuccess = {
      candles: closed.candles,
      aggregations,
      audit: {
        fetch: {
          requestedSymbol: symbol,
          requestedTimeframe: timeframe,
          startDate,
          endDate,
          rawCandlesReceived: normalized.audit.rawCandlesReceived,
          normalizedCandles: normalized.audit.normalizedCandles,
          invalidCandlesRemoved: normalized.audit.invalidCandlesRemoved,
          duplicateCandlesRemoved: normalized.audit.duplicateCandlesRemoved,
          incompleteCandlesRemoved: closed.incompleteCandlesRemoved,
          finalLtfCandlesUsed: closed.candles.length,
          firstLtfCandleTime: firstTime(closed.candles),
          lastLtfCandleTime: lastTime(closed.candles)
        },
        aggregation: {
          ltfCount: closed.candles.length,
          itfTimeframe: auditTimeframes.itf,
          itfCount: itfCandles.length,
          htfTimeframe: auditTimeframes.htf,
          htfCount: htfCandles.length,
          firstItfCandleTime: firstTime(itfCandles),
          lastItfCandleTime: lastTime(itfCandles),
          firstHtfCandleTime: firstTime(htfCandles),
          lastHtfCandleTime: lastTime(htfCandles),
          allAggregateCounts: aggregateCounts
        },
        quality
      }
    };

    return NextResponse.json(response);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Network failure while loading candles.";
    return errorResponse(message, 500);
  }
}

function buildAggregations(candles: NormalizedCandle[], sourceTimeframe: Timeframe) {
  const aggregations: Partial<Record<Timeframe, NormalizedCandle[]>> = {};

  for (const target of getAggregateTargets(sourceTimeframe)) {
    aggregations[target] = aggregateCandles(candles, target);
  }

  return aggregations;
}

function buildFinageUrl(
  symbol: string,
  timeframe: Timeframe,
  startDate: string,
  endDate: string,
  apiKey: string
) {
  const interval = FINAGE_INTERVALS[timeframe];

  if (!interval) {
    throw new Error(`Unsupported Finage fetch timeframe: ${timeframe}`);
  }

  const url = new URL(
    `https://api.finage.co.uk/agg/forex/${encodeURIComponent(symbol)}/${interval}/minutes/${startDate}/${endDate}`
  );
  url.searchParams.set("apikey", apiKey);
  url.searchParams.set("limit", "30000");

  console.log(`Fetching candles from Finage: ${url.toString()}`);
  return url;
}

function validateRequest(
  symbol: string,
  timeframe: string,
  startDate: string,
  endDate: string
): string | null {
  if (!symbol) {
    return "Symbol is required.";
  }

  if (!timeframe) {
    return "Timeframe is required.";
  }

  if (!isSupportedTimeframe(timeframe)) {
    return "Unsupported timeframe. Use 1m, 5m, 15m, or 60m.";
  }

  if (!FINAGE_INTERVALS[timeframe]) {
    return "Unsupported Finage fetch timeframe. Use 1m, 5m, 15m, or 60m.";
  }

  if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
    return "Start date and end date must use YYYY-MM-DD format.";
  }

  if (Date.parse(startDate) > Date.parse(endDate)) {
    return "Invalid date range. Start date must be before or equal to end date.";
  }

  return null;
}

function normalizeSymbol(symbol: string | null) {
  return (symbol ?? "").trim().toUpperCase();
}

function isIsoDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`));
}

function firstTime(candles: NormalizedCandle[]) {
  return candles[0]?.time ?? null;
}

function lastTime(candles: NormalizedCandle[]) {
  return candles[candles.length - 1]?.time ?? null;
}

function errorResponse(error: string, status: number) {
  const response: CandleApiError = { error };
  return NextResponse.json(response, { status });
}
