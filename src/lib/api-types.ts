import type { NormalizedCandle, Timeframe } from "./candles";

export type FetchAudit = {
  requestedSymbol: string;
  requestedTimeframe: Timeframe;
  startDate: string;
  endDate: string;
  rawCandlesReceived: number;
  normalizedCandles: number;
  invalidCandlesRemoved: number;
  duplicateCandlesRemoved: number;
  incompleteCandlesRemoved: number;
  finalLtfCandlesUsed: number;
  firstLtfCandleTime: string | null;
  lastLtfCandleTime: string | null;
};

export type AggregationAudit = {
  ltfCount: number;
  itfTimeframe: Timeframe | null;
  itfCount: number;
  htfTimeframe: Timeframe | null;
  htfCount: number;
  firstItfCandleTime: string | null;
  lastItfCandleTime: string | null;
  firstHtfCandleTime: string | null;
  lastHtfCandleTime: string | null;
  allAggregateCounts: Partial<Record<Timeframe, number>>;
};

export type DataQualityAudit = {
  sortedCorrectly: boolean;
  duplicateTimestamps: boolean;
  missingOhlc: boolean;
  validCandleStructure: boolean;
  aggregationAligned: boolean;
};

export type CandleApiSuccess = {
  candles: NormalizedCandle[];
  aggregations: Partial<Record<Timeframe, NormalizedCandle[]>>;
  audit: {
    fetch: FetchAudit;
    aggregation: AggregationAudit;
    quality: DataQualityAudit;
  };
};

export type CandleApiError = {
  error: string;
};

export type CandleApiResponse = CandleApiSuccess | CandleApiError;
