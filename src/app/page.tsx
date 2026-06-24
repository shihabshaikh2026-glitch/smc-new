"use client";

import {
  createChart,
  ColorType,
  CandlestickSeries,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CandleApiSuccess } from "@/lib/api-types";
import { getTimeframeMs, type NormalizedCandle, type Timeframe } from "@/lib/candles";
import {
  scanEntrySignals,
  STRATEGY_MODE_SETTINGS,
  type EntrySignal,
  type EntryDebugSummary,
  type SetupFormingMarker,
  type StrategyMode
} from "@/lib/entry-signals";
import { mergeNewClosedCandles } from "@/lib/live";
import { clampRevealCount, getRevealedCandles } from "@/lib/replay";
import {
  buildStrategyContext,
  type ContextLevel,
  type StrategyContextResult
} from "@/lib/strategy-context";
import { detectVisualEvents, type VisualMarker, type VisualEventSummary } from "@/lib/visual-events";

const TIMEFRAMES: Timeframe[] = ["1m", "5m", "15m", "60m"];
const DEFAULT_SYMBOL = "XAUUSD";
const STRATEGY_MODES: StrategyMode[] = ["SIGNAL_TEST", "RAPID_MOMENTUM", "EASY_SCALP", "NORMAL_SCALP", "STRICT_PRO"];
const REPLAY_SPEEDS = [
  { label: "1x", ms: 1200 },
  { label: "2x", ms: 650 },
  { label: "5x", ms: 250 }
];

type LiveStatus = {
  lastFetchTime: string | null;
  lastClosedCandleTime: string | null;
  newCandlesAdded: number;
  duplicateCandlesIgnored: number;
  apiErrorStatus: string | null;
};

type TooltipState = {
  x: number;
  y: number;
  candle: NormalizedCandle;
} | null;

type ChartOverlayOptions = {
  sslSweeps: boolean;
  bslSweeps: boolean;
  impulses: boolean;
  momentum: boolean;
  structure: boolean;
  setupForming: boolean;
  entrySignals: boolean;
  signalRiskLines: boolean;
  contextLevels: boolean;
  premiumDiscount: boolean;
  sessionRange: boolean;
  currentPrice: boolean;
};

type ChartOverlayKey = keyof ChartOverlayOptions;

const DEFAULT_CHART_OVERLAYS: ChartOverlayOptions = {
  sslSweeps: true,
  bslSweeps: true,
  impulses: true,
  momentum: true,
  structure: true,
  setupForming: true,
  entrySignals: true,
  signalRiskLines: true,
  contextLevels: true,
  premiumDiscount: true,
  sessionRange: true,
  currentPrice: true
};

const CHART_OVERLAY_CONTROLS: Array<{ key: ChartOverlayKey; label: string; tone: string }> = [
  { key: "sslSweeps", label: "SSL sweep", tone: "#0d8a5a" },
  { key: "bslSweeps", label: "BSL sweep", tone: "#b9382d" },
  { key: "impulses", label: "Impulse", tone: "#146cba" },
  { key: "momentum", label: "Momentum", tone: "#c27a00" },
  { key: "structure", label: "Structure", tone: "#5d5fef" },
  { key: "setupForming", label: "Setup forming", tone: "#6f5bd6" },
  { key: "entrySignals", label: "BUY/SELL", tone: "#087f5b" },
  { key: "signalRiskLines", label: "Entry SL/TP", tone: "#8b3f2c" },
  { key: "contextLevels", label: "Context levels", tone: "#7b4ab8" },
  { key: "premiumDiscount", label: "Premium/discount", tone: "#aa5b00" },
  { key: "sessionRange", label: "Session range", tone: "#0f72b8" },
  { key: "currentPrice", label: "Current price", tone: "#1268b3" }
];

export default function Home() {
  const [symbol, setSymbol] = useState(DEFAULT_SYMBOL);
  const [timeframe, setTimeframe] = useState<Timeframe>("1m");
  const [startDate, setStartDate] = useState("2025-12-20");
  const [endDate, setEndDate] = useState("2026-01-01");
  const [data, setData] = useState<CandleApiSuccess | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [replayMode, setReplayMode] = useState(false);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayStart, setReplayStart] = useState(50);
  const [replayRevealCount, setReplayRevealCount] = useState(0);
  const [replaySpeedMs, setReplaySpeedMs] = useState(REPLAY_SPEEDS[0].ms);
  const [liveMode, setLiveMode] = useState(false);
  const [liveStatus, setLiveStatus] = useState<LiveStatus>({
    lastFetchTime: null,
    lastClosedCandleTime: null,
    newCandlesAdded: 0,
    duplicateCandlesIgnored: 0,
    apiErrorStatus: null
  });
  const [selectedMarker, setSelectedMarker] = useState<VisualMarker | null>(null);
  const [selectedSignal, setSelectedSignal] = useState<EntrySignal | null>(null);
  const [visibleRange, setVisibleRange] = useState("all candles");
  const [strategyMode, setStrategyMode] = useState<StrategyMode>("EASY_SCALP");
  const [chartOverlays, setChartOverlays] = useState<ChartOverlayOptions>(DEFAULT_CHART_OVERLAYS);

  async function loadCandles() {
    setLoading(true);
    setError(null);
    setSelectedMarker(null);
    setSelectedSignal(null);
    setLiveMode(false);
    setReplayPlaying(false);

    try {
      const payload = await fetchCandles(symbol, timeframe, startDate, endDate);
      setData(payload);
      setReplayRevealCount(payload.candles.length);
      setReplayStart(Math.min(50, payload.candles.length));
      setLiveStatus((current) => ({
        ...current,
        lastClosedCandleTime: payload.candles.at(-1)?.time ?? null,
        apiErrorStatus: null
      }));
    } catch (loadError) {
      setData(null);
      setError(loadError instanceof Error ? loadError.message : "Unable to load candle data.");
    } finally {
      setLoading(false);
    }
  }

  const visibleCandles = useMemo(() => {
    if (!data) {
      return [];
    }

    return replayMode ? getRevealedCandles(data.candles, replayRevealCount) : data.candles;
  }, [data, replayMode, replayRevealCount]);

  const eventResult = useMemo(
    () =>
      detectVisualEvents(visibleCandles, {
        replayModeActive: replayMode,
        liveModeActive: liveMode
      }),
    [visibleCandles, replayMode, liveMode]
  );
  const strategyContext = useMemo(
    () =>
      buildStrategyContext(visibleCandles, timeframe, {
        includeAudit: visibleCandles.length > 0,
        visualMarkers: eventResult.markers
      }),
    [visibleCandles, timeframe, eventResult.markers]
  );
  const entryResult = useMemo(
    () => scanEntrySignals(visibleCandles, timeframe, strategyMode, { markers: eventResult.markers }),
    [visibleCandles, timeframe, strategyMode, eventResult.markers]
  );
  const chartMarkers = useMemo(
    () => eventResult.markers.filter((marker) => isMarkerOverlayVisible(marker, chartOverlays)),
    [eventResult.markers, chartOverlays]
  );
  const chartSignals = useMemo(
    () => (chartOverlays.entrySignals ? entryResult.signals : []),
    [chartOverlays.entrySignals, entryResult.signals]
  );
  const chartSetupForming = useMemo(
    () => (chartOverlays.setupForming ? entryResult.setupForming : []),
    [chartOverlays.setupForming, entryResult.setupForming]
  );
  const latestConfirmedSignal = useMemo(() => entryResult.signals.at(-1) ?? null, [entryResult.signals]);

  const latestClose = visibleCandles.at(-1)?.close ?? null;
  const currentReplayCandle = replayMode ? visibleCandles.at(-1) ?? null : null;

  useEffect(() => {
    if (!replayPlaying || !data || !replayMode) {
      return;
    }

    const timer = window.setInterval(() => {
      setReplayRevealCount((current) => {
        if (current >= data.candles.length) {
          setReplayPlaying(false);
          return current;
        }

        return current + 1;
      });
    }, replaySpeedMs);

    return () => window.clearInterval(timer);
  }, [data, replayMode, replayPlaying, replaySpeedMs]);

  useEffect(() => {
    if (!liveMode || !data || replayMode) {
      return;
    }

    const currentData = data;
    const pollMs = Math.max(15_000, Math.min(getTimeframeMs(timeframe), 60_000));

    async function pollLatest() {
      try {
        const today = new Date().toISOString().slice(0, 10);
        const payload = await fetchCandles(symbol, timeframe, startDate, today);
        const merged = mergeNewClosedCandles(currentData.candles, payload.candles, timeframe);

        setData({
          ...payload,
          candles: merged.candles
        });
        setLiveStatus({
          lastFetchTime: new Date().toISOString(),
          lastClosedCandleTime: merged.candles.at(-1)?.time ?? null,
          newCandlesAdded: merged.newCandlesAdded,
          duplicateCandlesIgnored: merged.duplicateCandlesIgnored,
          apiErrorStatus: null
        });
      } catch (pollError) {
        setLiveStatus((current) => ({
          ...current,
          lastFetchTime: new Date().toISOString(),
          apiErrorStatus: pollError instanceof Error ? pollError.message : "Live refresh failed."
        }));
      }
    }

    const timer = window.setInterval(pollLatest, pollMs);
    return () => window.clearInterval(timer);
  }, [data, endDate, liveMode, replayMode, startDate, symbol, timeframe]);

  function startReplay() {
    if (!data) {
      return;
    }

    setLiveMode(false);
    setReplayMode(true);
    setReplayPlaying(false);
    setReplayRevealCount(clampRevealCount(replayStart, data.candles.length));
  }

  function stepReplay() {
    if (!data) {
      return;
    }

    setReplayMode(true);
    setReplayRevealCount((current) => clampRevealCount(current + 1, data.candles.length));
  }

  return (
    <main className="page">
      <div className="shell">
        <section className="main">
          <div className="titlebar">
            <div>
              <h1>XAUUSD Chart Engine</h1>
              <p className="subtitle">
                HTF/ITF context, visual events, replay, live refresh, and confirmed entry diagnostics.
              </p>
            </div>
          </div>

          <div className="toolbar">
            <div className="field">
              <label htmlFor="symbol">Symbol</label>
              <select id="symbol" value={symbol} onChange={(event) => setSymbol(event.target.value)}>
                <option value="XAUUSD">XAUUSD</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="timeframe">Timeframe</label>
              <select
                id="timeframe"
                value={timeframe}
                onChange={(event) => setTimeframe(event.target.value as Timeframe)}
              >
                {TIMEFRAMES.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="startDate">Start date</label>
              <input
                id="startDate"
                type="date"
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="endDate">End date</label>
              <input
                id="endDate"
                type="date"
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
              />
            </div>

            <button className="load-button" onClick={loadCandles} disabled={loading}>
              {loading ? "Loading..." : "Load Data"}
            </button>
          </div>

          <div className="strategy-mode-row">
            <div className="field">
              <label htmlFor="strategyMode">Strategy mode</label>
              <select
                id="strategyMode"
                value={strategyMode}
                onChange={(event) => setStrategyMode(event.target.value as StrategyMode)}
              >
                {STRATEGY_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {STRATEGY_MODE_SETTINGS[mode].label}
                  </option>
                ))}
              </select>
            </div>
            <span>
              minScore {STRATEGY_MODE_SETTINGS[strategyMode].minScore}, minRR{" "}
              {STRATEGY_MODE_SETTINGS[strategyMode].minRR}
            </span>
          </div>

          <ReplayLiveControls
            data={data}
            replayMode={replayMode}
            replayPlaying={replayPlaying}
            replayStart={replayStart}
            replayRevealCount={replayRevealCount}
            replaySpeedMs={replaySpeedMs}
            liveMode={liveMode}
            currentReplayCandle={currentReplayCandle}
            liveStatus={liveStatus}
            onReplayStartChange={setReplayStart}
            onStartReplay={startReplay}
            onExitReplay={() => {
              setReplayMode(false);
              setReplayPlaying(false);
              setReplayRevealCount(data?.candles.length ?? 0);
            }}
            onStepReplay={stepReplay}
            onReplayPlayingChange={setReplayPlaying}
            onReplaySpeedChange={setReplaySpeedMs}
            onLiveModeChange={(active) => {
              setReplayMode(false);
              setReplayPlaying(false);
              setLiveMode(active);
            }}
          />

          <section className="chart-panel">
            <SignalStatusBanner signal={latestConfirmedSignal} mode={strategyMode} />
            <div className="chart-topline">
              <div className="chart-title">
                {data ? `${data.audit.fetch.requestedSymbol} ${data.audit.fetch.requestedTimeframe}` : "Candlestick Chart"}
              </div>
              <div className="chart-stats">
                <span>Candles: {visibleCandles.length}</span>
                <span>Events: {chartMarkers.length} / {eventResult.markers.length}</span>
                <span>Signals: {chartSignals.length} / {entryResult.signals.length}</span>
                <span>Forming: {chartSetupForming.length} / {entryResult.setupForming.length}</span>
                <span>Current price: {latestClose ? latestClose.toFixed(2) : "-"}</span>
                <span>Visible: {visibleRange}</span>
              </div>
            </div>
            <ChartOverlayControls
              overlays={chartOverlays}
              onOverlayChange={(key, checked) =>
                setChartOverlays((current) => ({
                  ...current,
                  [key]: checked
                }))
              }
              onAllChange={(checked) =>
                setChartOverlays(
                  Object.fromEntries(
                    Object.keys(DEFAULT_CHART_OVERLAYS).map((key) => [key, checked])
                  ) as ChartOverlayOptions
                )
              }
              onReset={() => setChartOverlays(DEFAULT_CHART_OVERLAYS)}
            />

            <div className="chart-wrap">
              {error ? (
                <div className="error-state">{error}</div>
              ) : visibleCandles.length ? (
                <CandleChart
                  candles={visibleCandles}
                  markers={chartMarkers}
                  signals={entryResult.signals}
                  setupForming={chartSetupForming}
                  strategyContext={strategyContext}
                  overlayOptions={chartOverlays}
                  selectedMarker={selectedMarker}
                  selectedSignal={selectedSignal}
                  onMarkerSelect={(marker) => {
                    setSelectedSignal(null);
                    setSelectedMarker(marker);
                  }}
                  onSignalSelect={(signal) => {
                    setSelectedMarker(null);
                    setSelectedSignal(signal);
                  }}
                  onVisibleRangeChange={setVisibleRange}
                />
              ) : (
                <div className="empty-state">Load Finage candle data to inspect the closed LTF series.</div>
              )}
            </div>
          </section>
        </section>

        <aside className="side-stack">
          <AuditPanel data={data} />
          <VisualEventPanel
            summary={eventResult.summary}
            markers={eventResult.markers}
            selectedMarker={selectedMarker}
            onSelectMarker={(marker) => {
              setSelectedSignal(null);
              setSelectedMarker(marker);
            }}
          />
          <StrategyContextPanel context={strategyContext} />
          <StrategyAuditPanel context={strategyContext} />
          <ConfirmedEntryPanel
            mode={strategyMode}
            debug={entryResult.debug}
            signals={entryResult.signals}
            setupForming={entryResult.setupForming}
            selectedSignal={selectedSignal}
            onSelectSignal={(signal) => {
              setSelectedMarker(null);
              setSelectedSignal(signal);
            }}
          />
        </aside>
      </div>
    </main>
  );
}

async function fetchCandles(
  symbol: string,
  timeframe: Timeframe,
  startDate: string,
  endDate: string
): Promise<CandleApiSuccess> {
  const params = new URLSearchParams({
    symbol,
    timeframe,
    startDate,
    endDate
  });
  const response = await fetch(`/api/candles?${params.toString()}`);
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.error ?? "Unable to load candle data.");
  }

  return payload;
}

function isMarkerOverlayVisible(marker: VisualMarker, overlays: ChartOverlayOptions) {
  if (marker.type === "SSL") return overlays.sslSweeps;
  if (marker.type === "BSL") return overlays.bslSweeps;
  if (marker.type === "BUYERS" || marker.type === "SELLERS") return overlays.impulses;
  if (marker.type === "MOMENTUM") return overlays.momentum;
  if (marker.type === "STRUCTURE") return overlays.structure;
  return true;
}

function ChartOverlayControls({
  overlays,
  onOverlayChange,
  onAllChange,
  onReset
}: {
  overlays: ChartOverlayOptions;
  onOverlayChange: (key: ChartOverlayKey, checked: boolean) => void;
  onAllChange: (checked: boolean) => void;
  onReset: () => void;
}) {
  return (
    <div className="chart-overlays">
      <div className="overlay-checks">
        {CHART_OVERLAY_CONTROLS.map((control) => (
          <label className="overlay-toggle" key={control.key}>
            <input
              type="checkbox"
              checked={overlays[control.key]}
              onChange={(event) => onOverlayChange(control.key, event.target.checked)}
            />
            <span className="overlay-dot" style={{ background: control.tone }} />
            {control.label}
          </label>
        ))}
      </div>
      <div className="overlay-actions">
        <button className="secondary-button small-button" type="button" onClick={() => onAllChange(true)}>
          All on
        </button>
        <button className="secondary-button small-button" type="button" onClick={() => onAllChange(false)}>
          All off
        </button>
        <button className="secondary-button small-button" type="button" onClick={onReset}>
          Reset
        </button>
      </div>
    </div>
  );
}

function CandleChart({
  candles,
  markers,
  signals,
  setupForming,
  strategyContext,
  overlayOptions,
  selectedMarker,
  selectedSignal,
  onMarkerSelect,
  onSignalSelect,
  onVisibleRangeChange
}: {
  candles: NormalizedCandle[];
  markers: VisualMarker[];
  signals: EntrySignal[];
  setupForming: SetupFormingMarker[];
  strategyContext: StrategyContextResult;
  overlayOptions: ChartOverlayOptions;
  selectedMarker: VisualMarker | null;
  selectedSignal: EntrySignal | null;
  onMarkerSelect: (marker: VisualMarker) => void;
  onSignalSelect: (signal: EntrySignal) => void;
  onVisibleRangeChange: (range: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const markerApiRef = useRef<{ setMarkers: (markers: unknown[]) => void } | null>(null);
  const priceLineRef = useRef<IPriceLine | null>(null);
  const selectedLineRef = useRef<IPriceLine | null>(null);
  const contextLineRefs = useRef<IPriceLine[]>([]);
  const signalLineRefs = useRef<IPriceLine[]>([]);
  const candleByTime = useMemo(
    () => new Map(candles.map((candle) => [Math.floor(candle.timestamp / 1000), candle])),
    [candles]
  );
  const markerById = useMemo(() => new Map(markers.map((marker) => [marker.id, marker])), [markers]);
  const signalById = useMemo(() => new Map(signals.map((signal) => [signal.id, signal])), [signals]);
  const selectedMarkerForChart = selectedMarker && markerById.has(selectedMarker.id) ? selectedMarker : null;
  const selectedSignalForChart =
    selectedSignal && signalById.has(selectedSignal.id) && (overlayOptions.entrySignals || overlayOptions.signalRiskLines)
      ? selectedSignal
      : null;
  const [tooltip, setTooltip] = useState<TooltipState>(null);
  const candleByTimeRef = useRef(candleByTime);
  const markerByIdRef = useRef(markerById);
  const signalByIdRef = useRef(signalById);
  const onMarkerSelectRef = useRef(onMarkerSelect);
  const onSignalSelectRef = useRef(onSignalSelect);
  const onVisibleRangeChangeRef = useRef(onVisibleRangeChange);

  useEffect(() => {
    candleByTimeRef.current = candleByTime;
    markerByIdRef.current = markerById;
    signalByIdRef.current = signalById;
    onMarkerSelectRef.current = onMarkerSelect;
    onSignalSelectRef.current = onSignalSelect;
    onVisibleRangeChangeRef.current = onVisibleRangeChange;
  });

  useEffect(() => {
    if (!containerRef.current) {
      return;
    }

    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#ffffff" },
        textColor: "#2e3a4f"
      },
      grid: {
        vertLines: { color: "#eef3f8" },
        horzLines: { color: "#eef3f8" }
      },
      crosshair: {
        mode: 1,
        vertLine: {
          color: "#9aa8ba",
          labelBackgroundColor: "#334155"
        },
        horzLine: {
          color: "#9aa8ba",
          labelBackgroundColor: "#334155"
        }
      },
      rightPriceScale: {
        borderColor: "#d9e1ee",
        scaleMargins: {
          top: 0.12,
          bottom: 0.12
        }
      },
      timeScale: {
        borderColor: "#d9e1ee",
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        barSpacing: 8,
        minBarSpacing: 2,
        fixLeftEdge: false,
        fixRightEdge: false
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true
      }
    });
    const series = chart.addSeries(CandlestickSeries, {
      upColor: "#16804f",
      downColor: "#c53a2b",
      borderUpColor: "#16804f",
      borderDownColor: "#c53a2b",
      wickUpColor: "#16804f",
      wickDownColor: "#c53a2b",
      priceLineVisible: false,
      lastValueVisible: true
    });

    chartRef.current = chart;
    seriesRef.current = series;
    markerApiRef.current = createSeriesMarkers(series, []) as unknown as {
      setMarkers: (markers: unknown[]) => void;
    };

    const markerApi = markerApiRef.current as {
      subscribeClick?: (handler: (param: { markers?: Array<{ id?: string }> }) => void) => void;
    };

    markerApi.subscribeClick?.((param) => {
      const id = param.markers?.[0]?.id;

      if (!id) {
        return;
      }

      const marker = markerByIdRef.current.get(id);

      if (marker) {
        onMarkerSelectRef.current(marker);
        return;
      }

      const signal = signalByIdRef.current.get(id);

      if (signal) {
        onSignalSelectRef.current(signal);
      }
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.point || param.time === undefined) {
        setTooltip(null);
        return;
      }

      const time = typeof param.time === "number" ? param.time : Number(param.time);
      const candle = candleByTimeRef.current.get(time);

      if (!candle) {
        setTooltip(null);
        return;
      }

      setTooltip({
        x: param.point.x,
        y: param.point.y,
        candle
      });
    });

    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range) {
        onVisibleRangeChangeRef.current("all candles");
        return;
      }

      onVisibleRangeChangeRef.current(`${Math.max(0, Math.floor(range.from))} - ${Math.ceil(range.to)}`);
    });

    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      markerApiRef.current = null;
      priceLineRef.current = null;
      selectedLineRef.current = null;
      contextLineRefs.current = [];
      signalLineRefs.current = [];
    };
  }, []);

  useEffect(() => {
    if (!seriesRef.current || !chartRef.current) {
      return;
    }

    seriesRef.current.setData(
      candles.map((candle) => ({
        time: Math.floor(candle.timestamp / 1000) as UTCTimestamp,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close
      }))
    );

    chartRef.current.timeScale().fitContent();
  }, [candles]);

  useEffect(() => {
    const signalMarkers = overlayOptions.entrySignals ? signals.map(toSignalMarker) : [];
    markerApiRef.current?.setMarkers([
      ...markers.map(toChartMarker),
      ...setupForming.map(toSetupFormingMarker),
      ...signalMarkers
    ]);
  }, [markers, overlayOptions.entrySignals, setupForming, signals]);

  useEffect(() => {
    if (!seriesRef.current) {
      return;
    }

    if (priceLineRef.current) {
      seriesRef.current.removePriceLine(priceLineRef.current);
      priceLineRef.current = null;
    }

    const latest = candles.at(-1);

    if (latest && overlayOptions.currentPrice) {
      priceLineRef.current = seriesRef.current.createPriceLine({
        price: latest.close,
        color: "#1268b3",
        lineWidth: 2,
        lineStyle: 0,
        axisLabelVisible: true,
        title: "Current"
      });
    }
  }, [candles, overlayOptions.currentPrice]);

  useEffect(() => {
    if (!seriesRef.current) {
      return;
    }

    for (const line of contextLineRefs.current) {
      seriesRef.current.removePriceLine(line);
    }

    contextLineRefs.current = createContextPriceLines(seriesRef.current, strategyContext, overlayOptions);
  }, [strategyContext, overlayOptions]);

  useEffect(() => {
    if (!seriesRef.current) {
      return;
    }

    for (const line of signalLineRefs.current) {
      seriesRef.current.removePriceLine(line);
    }

    signalLineRefs.current = createSignalPriceLines(seriesRef.current, signals, overlayOptions);
  }, [signals, overlayOptions]);

  useEffect(() => {
    if (!seriesRef.current) {
      return;
    }

    if (selectedLineRef.current) {
      seriesRef.current.removePriceLine(selectedLineRef.current);
      selectedLineRef.current = null;
    }

    if (selectedMarkerForChart) {
      selectedLineRef.current = seriesRef.current.createPriceLine({
        price: selectedMarkerForChart.price,
        color: "#6f5bd6",
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: selectedMarkerForChart.type
      });
    }

    if (selectedSignalForChart) {
      const buy = isBuySignal(selectedSignalForChart);
      selectedLineRef.current = seriesRef.current.createPriceLine({
        price: selectedSignalForChart.entry,
        color:
          selectedSignalForChart.strategy === "RAPID_MOMENTUM"
            ? buy
              ? "#5d5fef"
              : "#d06c00"
            : buy
              ? "#087f5b"
              : "#b42318",
        lineWidth: 2,
        lineStyle: 0,
        axisLabelVisible: true,
        title: selectedSignalForChart.label
      });
    }
  }, [selectedMarkerForChart, selectedSignalForChart]);

  return (
    <div className="chart-stage">
      <div ref={containerRef} className="chart-canvas" />
      <ChartLegend overlays={overlayOptions} markers={markers} signals={signals} setupForming={setupForming} />
      {tooltip ? <CandleTooltip tooltip={tooltip} /> : null}
    </div>
  );
}

function toChartMarker(marker: VisualMarker) {
  const above = marker.type === "BSL" || marker.type === "SELLERS" || marker.direction === "bearish";

  return {
    id: marker.id,
    time: Math.floor(marker.timestamp / 1000) as UTCTimestamp,
    position: above ? "aboveBar" : "belowBar",
    color: markerColor(marker),
    shape: markerShape(marker),
    text: marker.type,
    size: marker.type === "MOMENTUM" ? 1.4 : 1
  };
}

function markerColor(marker: VisualMarker) {
  if (marker.type === "SSL") return "#0d8a5a";
  if (marker.type === "BSL") return "#b9382d";
  if (marker.type === "BUYERS") return "#146cba";
  if (marker.type === "SELLERS") return "#a33b8f";
  if (marker.type === "MOMENTUM") return "#c27a00";
  return "#5d5fef";
}

function markerShape(marker: VisualMarker) {
  if (marker.type === "SSL" || marker.type === "BUYERS") return "arrowUp";
  if (marker.type === "BSL" || marker.type === "SELLERS") return "arrowDown";
  if (marker.type === "MOMENTUM") return "circle";
  return "square";
}

function toSetupFormingMarker(marker: SetupFormingMarker) {
  return {
    id: marker.id,
    time: Math.floor(marker.timestamp / 1000) as UTCTimestamp,
    position: marker.direction === "BUY" ? "belowBar" : "aboveBar",
    color: "#6f5bd6",
    shape: "circle",
    text: "SETUP FORMING",
    size: 1.2
  };
}

function ChartLegend({
  overlays,
  markers,
  signals,
  setupForming
}: {
  overlays: ChartOverlayOptions;
  markers: VisualMarker[];
  signals: EntrySignal[];
  setupForming: SetupFormingMarker[];
}) {
  const items = [
    overlays.sslSweeps && markers.some((marker) => marker.type === "SSL")
      ? { label: "SSL", color: "#0d8a5a" }
      : null,
    overlays.bslSweeps && markers.some((marker) => marker.type === "BSL")
      ? { label: "BSL", color: "#b9382d" }
      : null,
    overlays.impulses && markers.some((marker) => marker.type === "BUYERS" || marker.type === "SELLERS")
      ? { label: "Impulse", color: "#146cba" }
      : null,
    overlays.momentum && markers.some((marker) => marker.type === "MOMENTUM")
      ? { label: "Momentum", color: "#c27a00" }
      : null,
    overlays.structure && markers.some((marker) => marker.type === "STRUCTURE")
      ? { label: "Structure", color: "#5d5fef" }
      : null,
    overlays.setupForming && setupForming.length
      ? { label: "Setup forming", color: "#6f5bd6" }
      : null,
    overlays.entrySignals && signals.length
      ? { label: signals.some((signal) => signal.strategy === "RAPID_MOMENTUM") ? "BUY/SELL + RAPID" : "BUY/SELL", color: "#087f5b" }
      : null,
    overlays.contextLevels ? { label: "Context", color: "#7b4ab8" } : null,
    overlays.premiumDiscount ? { label: "Premium/discount", color: "#aa5b00" } : null,
    overlays.sessionRange ? { label: "Session", color: "#0f72b8" } : null
  ].filter((item): item is { label: string; color: string } => item !== null);

  if (!items.length) {
    return null;
  }

  return (
    <div className="chart-legend">
      {items.map((item) => (
        <span key={item.label}>
          <i style={{ background: item.color }} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

function toSignalMarker(signal: EntrySignal) {
  const rapid = signal.strategy === "RAPID_MOMENTUM";
  const buy = isBuySignal(signal);

  return {
    id: signal.id,
    time: Math.floor(Date.parse(signal.time) / 1000) as UTCTimestamp,
    position: buy ? "belowBar" : "aboveBar",
    color: rapid ? (buy ? "#5d5fef" : "#d06c00") : buy ? "#087f5b" : "#b42318",
    shape: buy ? "arrowUp" : "arrowDown",
    text: signal.label,
    size: 1.8
  };
}

function isBuySignal(signal: EntrySignal) {
  return signal.type === "BUY" || signal.type === "RAPID_BUY";
}

function createContextPriceLines(
  series: ISeriesApi<"Candlestick">,
  context: StrategyContextResult,
  overlays: ChartOverlayOptions
): IPriceLine[] {
  const lines: IPriceLine[] = [];

  if (overlays.contextLevels) {
    const strongestLevels = context.levels
      .slice()
      .sort((a, b) => b.strength - a.strength)
      .slice(0, 10);

    for (const level of strongestLevels) {
      lines.push(
        series.createPriceLine({
          price: level.price,
          color: level.timeframe === context.roles.htf ? "#7b4ab8" : "#60748f",
          lineWidth: level.timeframe === context.roles.htf ? 2 : 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: `${level.timeframe} ${level.type}`
        })
      );
    }
  }

  if (overlays.premiumDiscount && context.location.rangeHigh !== null) {
    lines.push(
      series.createPriceLine({
        price: context.location.rangeHigh,
        color: "#aa5b00",
        lineWidth: 1,
        lineStyle: 1,
        axisLabelVisible: true,
        title: "Premium high"
      })
    );
  }

  if (overlays.premiumDiscount && context.location.rangeLow !== null) {
    lines.push(
      series.createPriceLine({
        price: context.location.rangeLow,
        color: "#087f5b",
        lineWidth: 1,
        lineStyle: 1,
        axisLabelVisible: true,
        title: "Discount low"
      })
    );
  }

  if (overlays.premiumDiscount && context.location.equilibrium !== null) {
    lines.push(
      series.createPriceLine({
        price: context.location.equilibrium,
        color: "#5f6b7a",
        lineWidth: 1,
        lineStyle: 0,
        axisLabelVisible: true,
        title: "Equilibrium"
      })
    );
  }

  if (overlays.sessionRange && context.session.sessionHigh !== null) {
    lines.push(
      series.createPriceLine({
        price: context.session.sessionHigh,
        color: "#0f72b8",
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: "Session high"
      })
    );
  }

  if (overlays.sessionRange && context.session.sessionLow !== null) {
    lines.push(
      series.createPriceLine({
        price: context.session.sessionLow,
        color: "#0f72b8",
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: "Session low"
      })
    );
  }

  return lines;
}

function createSignalPriceLines(
  series: ISeriesApi<"Candlestick">,
  signals: EntrySignal[],
  overlays: ChartOverlayOptions
): IPriceLine[] {
  const lines: IPriceLine[] = [];

  if (!overlays.signalRiskLines) {
    return lines;
  }

  for (const signal of signals.slice(-5)) {
    const buy = isBuySignal(signal);
    const entryColor = signal.strategy === "RAPID_MOMENTUM" ? (buy ? "#5d5fef" : "#d06c00") : buy ? "#087f5b" : "#b42318";

    lines.push(
      series.createPriceLine({
        price: signal.entry,
        color: entryColor,
        lineWidth: 2,
        lineStyle: 0,
        axisLabelVisible: true,
        title: `${signal.label} entry`
      }),
      series.createPriceLine({
        price: signal.stopLoss,
        color: "#b42318",
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: "SL"
      }),
      series.createPriceLine({
        price: signal.takeProfit,
        color: "#087f5b",
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: "TP"
      })
    );
  }

  return lines;
}

function CandleTooltip({ tooltip }: { tooltip: NonNullable<TooltipState> }) {
  const { candle } = tooltip;

  return (
    <div
      className="candle-tooltip"
      style={{
        left: Math.min(tooltip.x + 14, 620),
        top: Math.max(tooltip.y - 10, 12)
      }}
    >
      <strong>{candle.time}</strong>
      <span>O {candle.open.toFixed(2)}</span>
      <span>H {candle.high.toFixed(2)}</span>
      <span>L {candle.low.toFixed(2)}</span>
      <span>C {candle.close.toFixed(2)}</span>
      <span>V {candle.volume ?? "-"}</span>
    </div>
  );
}

function ReplayLiveControls({
  data,
  replayMode,
  replayPlaying,
  replayStart,
  replayRevealCount,
  replaySpeedMs,
  liveMode,
  currentReplayCandle,
  liveStatus,
  onReplayStartChange,
  onStartReplay,
  onExitReplay,
  onStepReplay,
  onReplayPlayingChange,
  onReplaySpeedChange,
  onLiveModeChange
}: {
  data: CandleApiSuccess | null;
  replayMode: boolean;
  replayPlaying: boolean;
  replayStart: number;
  replayRevealCount: number;
  replaySpeedMs: number;
  liveMode: boolean;
  currentReplayCandle: NormalizedCandle | null;
  liveStatus: LiveStatus;
  onReplayStartChange: (value: number) => void;
  onStartReplay: () => void;
  onExitReplay: () => void;
  onStepReplay: () => void;
  onReplayPlayingChange: (value: boolean) => void;
  onReplaySpeedChange: (value: number) => void;
  onLiveModeChange: (value: boolean) => void;
}) {
  const total = data?.candles.length ?? 0;

  return (
    <section className="mode-panel">
      <div className="mode-controls">
        <div className="field compact-field">
          <label htmlFor="replayStart">Replay start candle</label>
          <input
            id="replayStart"
            type="number"
            min={1}
            max={Math.max(1, total)}
            value={replayStart}
            onChange={(event) => onReplayStartChange(Number(event.target.value))}
            disabled={!data}
          />
        </div>
        <button className="secondary-button" onClick={onStartReplay} disabled={!data}>
          Start Replay
        </button>
        <button className="secondary-button" onClick={onStepReplay} disabled={!data || replayRevealCount >= total}>
          Step +1
        </button>
        <button
          className="secondary-button"
          onClick={() => onReplayPlayingChange(!replayPlaying)}
          disabled={!data || !replayMode || replayRevealCount >= total}
        >
          {replayPlaying ? "Pause" : "Play"}
        </button>
        <select
          className="compact-select"
          value={replaySpeedMs}
          onChange={(event) => onReplaySpeedChange(Number(event.target.value))}
        >
          {REPLAY_SPEEDS.map((speed) => (
            <option key={speed.ms} value={speed.ms}>
              {speed.label}
            </option>
          ))}
        </select>
        <button className="secondary-button" onClick={onExitReplay} disabled={!replayMode}>
          Exit Replay
        </button>
        <label className="toggle">
          <input
            type="checkbox"
            checked={liveMode}
            disabled={!data || replayMode}
            onChange={(event) => onLiveModeChange(event.target.checked)}
          />
          Live refresh
        </label>
      </div>

      <div className="status-strip">
        <span>Replay: {replayMode ? "active" : "off"}</span>
        <span>Current: {currentReplayCandle?.time ?? "-"}</span>
        <span>Revealed: {replayMode ? replayRevealCount : total} / {total}</span>
        <span>Session: {currentReplayCandle ? sessionName(currentReplayCandle) : "-"}</span>
        <span>Last fetch: {liveStatus.lastFetchTime ?? "-"}</span>
        <span>Last closed: {liveStatus.lastClosedCandleTime ?? "-"}</span>
        <span>New: {liveStatus.newCandlesAdded}</span>
        <span>API: {liveStatus.apiErrorStatus ?? "ok"}</span>
      </div>
    </section>
  );
}

function sessionName(candle: NormalizedCandle) {
  const hour = new Date(candle.timestamp).getUTCHours();

  if (hour >= 0 && hour < 7) return "Asia";
  if (hour >= 7 && hour < 13) return "London";
  if (hour >= 13 && hour < 21) return "New York";
  return "After-hours";
}

function AuditPanel({ data }: { data: CandleApiSuccess | null }) {
  return (
    <section className="audit-panel">
      <h2>Data Audit</h2>
      {!data ? (
        <p className="subtitle">No data loaded yet.</p>
      ) : (
        <>
          <AuditSection
            title="Fetch Audit"
            rows={[
              ["requested symbol", data.audit.fetch.requestedSymbol],
              ["requested timeframe", data.audit.fetch.requestedTimeframe],
              ["start date", data.audit.fetch.startDate],
              ["end date", data.audit.fetch.endDate],
              ["raw candles received", data.audit.fetch.rawCandlesReceived],
              ["normalized candles", data.audit.fetch.normalizedCandles],
              ["invalid candles removed", data.audit.fetch.invalidCandlesRemoved],
              ["duplicate candles removed", data.audit.fetch.duplicateCandlesRemoved],
              ["incomplete candles removed", data.audit.fetch.incompleteCandlesRemoved],
              ["final LTF candles used", data.audit.fetch.finalLtfCandlesUsed],
              ["first LTF candle time", data.audit.fetch.firstLtfCandleTime ?? "-"],
              ["last LTF candle time", data.audit.fetch.lastLtfCandleTime ?? "-"]
            ]}
          />

          <AuditSection
            title="Aggregation Audit"
            rows={[
              ["LTF count", data.audit.aggregation.ltfCount],
              ["ITF timeframe", data.audit.aggregation.itfTimeframe ?? "-"],
              ["ITF count", data.audit.aggregation.itfCount],
              ["HTF timeframe", data.audit.aggregation.htfTimeframe ?? "-"],
              ["HTF count", data.audit.aggregation.htfCount],
              ["first ITF candle time", data.audit.aggregation.firstItfCandleTime ?? "-"],
              ["last ITF candle time", data.audit.aggregation.lastItfCandleTime ?? "-"],
              ["first HTF candle time", data.audit.aggregation.firstHtfCandleTime ?? "-"],
              ["last HTF candle time", data.audit.aggregation.lastHtfCandleTime ?? "-"]
            ]}
          />

          <AuditSection
            title="Data Quality"
            rows={[
              ["sorted correctly", data.audit.quality.sortedCorrectly],
              ["duplicate timestamps", data.audit.quality.duplicateTimestamps],
              ["missing OHLC", data.audit.quality.missingOhlc],
              ["valid candle structure", data.audit.quality.validCandleStructure],
              ["aggregation aligned", data.audit.quality.aggregationAligned]
            ]}
          />
        </>
      )}
    </section>
  );
}

function VisualEventPanel({
  summary,
  markers,
  selectedMarker,
  onSelectMarker
}: {
  summary: VisualEventSummary;
  markers: VisualMarker[];
  selectedMarker: VisualMarker | null;
  onSelectMarker: (marker: VisualMarker) => void;
}) {
  return (
    <section className="audit-panel">
      <h2>Visual Events</h2>
      <AuditSection
        title="Event Summary"
        rows={[
          ["candles analyzed", summary.candlesAnalyzed],
          ["SSL count", summary.sslCount],
          ["BSL count", summary.bslCount],
          ["BUYERS count", summary.buyersCount],
          ["SELLERS count", summary.sellersCount],
          ["MOMENTUM count", summary.momentumCount],
          ["STRUCTURE count", summary.structureCount],
          ["invalid markers skipped", summary.invalidMarkersSkipped],
          ["replay mode active", summary.replayModeActive],
          ["live mode active", summary.liveModeActive]
        ]}
      />

      <section className="audit-section">
        <h3>Marker Detail</h3>
        {selectedMarker ? (
          <div className="marker-detail">
            <strong>{selectedMarker.type}</strong>
            <span>Time: {selectedMarker.time}</span>
            <span>Price: {selectedMarker.price.toFixed(2)}</span>
            <span>ATR: {selectedMarker.atr ?? "-"}</span>
            <span>Swing: {selectedMarker.relatedSwingLevel ?? "-"}</span>
            <span>Status: {selectedMarker.confirmationStatus}</span>
            <p>{selectedMarker.reason}</p>
          </div>
        ) : (
          <p className="subtitle">Select a marker below to inspect the visual event.</p>
        )}
      </section>

      <section className="audit-section">
        <h3>Recent Markers</h3>
        <div className="marker-list">
          {markers.slice(-18).reverse().map((marker) => (
            <button
              className={selectedMarker?.id === marker.id ? "marker-row active-marker" : "marker-row"}
              key={marker.id}
              onClick={() => onSelectMarker(marker)}
            >
              <span>{marker.type}</span>
              <small>{marker.time}</small>
            </button>
          ))}
        </div>
      </section>
    </section>
  );
}

function StrategyContextPanel({ context }: { context: StrategyContextResult }) {
  return (
    <section className="audit-panel strategy-panel">
      <h2>Strategy Context</h2>
      <AuditSection
        title="HTF Context"
        rows={[
          ["HTF timeframe", context.htf.timeframe],
          ["HTF bias", context.htf.bias],
          ["HTF enough data", context.htf.enoughData],
          ["HTF score", context.htf.score],
          ["HTF confidence", context.htf.confidence],
          ["latest HTF close", context.htf.latestClosedCandleTime ?? "-"]
        ]}
      />
      <ReasonList reasons={context.htf.reasons} />

      <AuditSection
        title="ITF Context"
        rows={[
          ["ITF timeframe", context.itf.timeframe],
          ["setup direction", context.itf.setupDirection],
          ["setup valid", context.itf.setupValid],
          ["ITF score", context.itf.score],
          ["latest ITF close", context.itf.latestClosedCandleTime ?? "-"]
        ]}
      />
      <ReasonList reasons={context.itf.reasons} />

      <AuditSection
        title="Location"
        rows={[
          ["zone", context.location.zone],
          ["range high", formatPrice(context.location.rangeHigh)],
          ["range low", formatPrice(context.location.rangeLow)],
          ["equilibrium", formatPrice(context.location.equilibrium)]
        ]}
      />

      <AuditSection
        title="Market"
        rows={[
          ["regime", context.market.regime],
          ["volatility", context.volatility.status],
          ["LTF ATR", formatPrice(context.volatility.ltfAtr)],
          ["ITF ATR", formatPrice(context.volatility.itfAtr)],
          ["volatility ratio", context.volatility.volatilityRatio ?? "-"],
          ["active session", context.session.activeSession],
          ["preferred session", context.session.preferredForXauusd]
        ]}
      />

      <AuditSection
        title="Readiness"
        rows={[
          ["long context score", context.readiness.longContextReadinessScore],
          ["short context score", context.readiness.shortContextReadinessScore],
          ["long reason", context.readiness.longReason],
          ["short reason", context.readiness.shortReason]
        ]}
      />

      <section className="audit-section">
        <h3>Context Lines</h3>
        <div className="level-list">
          {context.levels.slice(0, 10).map((level) => (
            <LevelRow level={level} key={`${level.timeframe}-${level.type}-${level.price}`} />
          ))}
        </div>
      </section>
    </section>
  );
}

function StrategyAuditPanel({ context }: { context: StrategyContextResult }) {
  return (
    <section className="audit-panel">
      <h2>Strategy Audit</h2>
      <AuditSection
        title="Context Audit"
        rows={[
          ["LTF candles analyzed", context.audit.ltfCandlesAnalyzed],
          ["ITF candles used", context.audit.itfCandlesUsed],
          ["HTF candles used", context.audit.htfCandlesUsed],
          ["HTF bullish count", context.audit.htfBullishCount],
          ["HTF bearish count", context.audit.htfBearishCount],
          ["HTF neutral count", context.audit.htfNeutralCount],
          ["HTF weak context count", context.audit.htfWeakContextCount],
          ["ITF bullish setup count", context.audit.itfBullishSetupCount],
          ["ITF bearish setup count", context.audit.itfBearishSetupCount],
          ["ITF no setup count", context.audit.itfNoSetupCount],
          ["premium count", context.audit.premiumCount],
          ["discount count", context.audit.discountCount],
          ["ranging count", context.audit.rangingCount],
          ["trending count", context.audit.trendingCount],
          ["low volatility count", context.audit.lowVolatilityCount],
          ["extreme volatility count", context.audit.extremeVolatilityCount],
          ["preferred session candles", context.audit.preferredSessionCandlesCount]
        ]}
      />
    </section>
  );
}

function ConfirmedEntryPanel({
  mode,
  debug,
  signals,
  setupForming,
  selectedSignal,
  onSelectSignal
}: {
  mode: StrategyMode;
  debug: EntryDebugSummary;
  signals: EntrySignal[];
  setupForming: SetupFormingMarker[];
  selectedSignal: EntrySignal | null;
  onSelectSignal: (signal: EntrySignal) => void;
}) {
  return (
    <section className="audit-panel entry-panel">
      <h2>Confirmed Entries</h2>
      <AuditSection
        title="Entry Summary"
        rows={[
          ["mode", STRATEGY_MODE_SETTINGS[mode].label],
          ["strict model checked", debug.strictModelChecked],
          ["strict model approved", debug.strictModelApproved],
          ["continuation model checked", debug.continuationModelChecked],
          ["continuation model approved", debug.continuationModelApproved],
          ["reversal model checked", debug.reversalModelChecked],
          ["reversal model approved", debug.reversalModelApproved],
          ["RAPID BUY created", debug.rapidBuyCreated],
          ["RAPID SELL created", debug.rapidSellCreated],
          ["RAPID BUY rendered", debug.rapidBuyRendered],
          ["RAPID SELL rendered", debug.rapidSellRendered],
          ["rapid rejected: HTF", debug.rapidRejectedByHTF],
          ["rapid rejected: ITF", debug.rapidRejectedByITF],
          ["rapid rejected: displacement", debug.rapidRejectedByWeakDisplacement],
          ["rapid rejected: breakout", debug.rapidRejectedByNoBreakout],
          ["rapid rejected: volatility", debug.rapidRejectedByVolatility],
          ["rapid rejected: RR / stop", debug.rapidRejectedByRR],
          ["rapid rejected: duplicate", debug.rapidRejectedByDuplicate],
          ["rapid rejected: nearby HTF level", debug.rapidRejectedByNearbyHTFLevel],
          ["candles checked", debug.candlesChecked],
          ["HTF enough data true", debug.htfEnoughDataTrue],
          ["HTF enough data false", debug.htfEnoughDataFalse],
          ["HTF weak context", debug.htfWeakContextCount],
          ["HTF allowed", debug.htfAllowed],
          ["ITF allowed", debug.itfAllowed],
          ["ITF setup count", debug.itfSetupCount],
          ["setup forming", debug.setupFormingCount],
          ["sweep found", debug.sweepFound],
          ["displacement found", debug.displacementFound],
          ["MSS found", debug.mssFound],
          ["retracement touched", debug.retracementTouched],
          ["LTF confirmation found", debug.ltfConfirmationFound],
          ["confirmation found", debug.confirmationFound],
          ["RR passed", debug.rrPassed],
          ["score passed", debug.scorePassed],
          ["BUY created", debug.buyCreated],
          ["SELL created", debug.sellCreated],
          ["BUY/SELL rendered", debug.buySellRendered],
          ["generated not rendered", debug.generatedNotRendered]
        ]}
      />

      <section className="audit-section">
        <h3>Selected Signal</h3>
        {selectedSignal ? (
          <div className="marker-detail">
            <strong>{selectedSignal.label}</strong>
            <span>Strategy: {selectedSignal.strategy}</span>
            <span>Model: {selectedSignal.model}</span>
            <span>Time: {selectedSignal.time}</span>
            <span>Entry: {selectedSignal.entry.toFixed(2)}</span>
            <span>SL: {selectedSignal.stopLoss.toFixed(2)}</span>
            <span>TP: {selectedSignal.takeProfit.toFixed(2)}</span>
            <span>RR: {selectedSignal.rr.toFixed(2)}</span>
            <span>Score: {selectedSignal.score}</span>
            <span>Mode: {STRATEGY_MODE_SETTINGS[selectedSignal.mode].label}</span>
            <span>Model checked: {selectedSignal.debug.modelChecked}</span>
            <span>Model approved: {selectedSignal.debug.modelApproved}</span>
            <span>Model rejected reason: {selectedSignal.debug.modelRejectedReason ?? "None"}</span>
            <span>Conditions passed: {selectedSignal.debug.conditionsPassed}</span>
            <span>RR check: {selectedSignal.debug.rr.toFixed(2)}</span>
            {selectedSignal.strategy === "RAPID_MOMENTUM" ? (
              <span>
                ATR {selectedSignal.debug.atr?.toFixed(2) ?? "-"} · body/ATR {selectedSignal.debug.bodyAtrRatio?.toFixed(2) ?? "-"} · breakout {selectedSignal.debug.breakoutLevel?.toFixed(2) ?? "-"}
              </span>
            ) : null}
            <p>{selectedSignal.reason}</p>
            <p>{selectedSignal.sequence.join(" -> ")}</p>
          </div>
        ) : (
          <p className="subtitle">Select a confirmed BUY or SELL entry below to inspect details.</p>
        )}
      </section>

      <section className="audit-section">
        <h3>Signals</h3>
        <div className="marker-list">
          {signals.slice(-12).reverse().map((signal) => (
            <button
              className={selectedSignal?.id === signal.id ? "marker-row active-marker" : "marker-row"}
              key={signal.id}
              onClick={() => onSelectSignal(signal)}
            >
              <span>{signal.label}</span>
              <small>
                {signal.time} {signal.model} RR {signal.rr.toFixed(2)}
              </small>
            </button>
          ))}
        </div>
      </section>

      <section className="audit-section">
        <h3>Setup Forming</h3>
        <div className="marker-list">
          {setupForming.length ? (
            setupForming.slice(-8).reverse().map((setup) => (
              <div className="marker-row setup-row" key={setup.id}>
                <span>{setup.direction}</span>
                <small>
                  {setup.time} {setup.stage.replaceAll("_", " ")}
                </small>
              </div>
            ))
          ) : (
            <p className="subtitle">No forming setups yet.</p>
          )}
        </div>
      </section>

      <section className="audit-section">
        <h3>Top Rejections</h3>
        <div className="reason-list">
          {debug.topRejectionReasons.length ? (
            debug.topRejectionReasons.slice(-6).map((reason, index) => (
              <p key={`${reason}-${index}`}>{reason}</p>
            ))
          ) : (
            <p>No rejection reasons yet.</p>
          )}
        </div>
      </section>

      <section className="audit-section">
        <h3>Model Rejection Reasons</h3>
        <div className="reason-list">
          {Object.entries(debug.modelRejectedReasons).map(([model, reasons]) => (
            <div key={model}>
              <strong>{model}</strong>
              {reasons.length ? (
                reasons.slice(-3).map((reason, index) => <p key={`${model}-${reason}-${index}`}>{reason}</p>)
              ) : (
                <p>No rejection reason recorded.</p>
              )}
            </div>
          ))}
        </div>
      </section>
    </section>
  );
}

function SignalStatusBanner({ signal, mode }: { signal: EntrySignal | null; mode: StrategyMode }) {
  const label = signal ? `${signal.label} confirmed via ${signal.model}` : "Waiting for BUY or SELL";
  const waitingMessage =
    mode === "STRICT_PRO"
      ? "Waiting for the full Strict SMC sequence."
      : mode === "RAPID_MOMENTUM"
        ? "Waiting for a closed-candle rapid momentum breakout."
      : "Waiting for an approved continuation or reversal scalp model.";

  return (
    <div className={signal ? `signal-banner signal-${signal.type.toLowerCase()}` : "signal-banner signal-idle"}>
      <div className="signal-banner-main">
        <strong>{label}</strong>
        <span>{signal ? "All conditions are met." : "No confirmed entry yet."}</span>
      </div>
      <div className="signal-banner-meta">
        {signal ? (
          <>
            <span>Model {signal.model}</span>
            <span>Entry {signal.entry.toFixed(2)}</span>
            <span>SL {signal.stopLoss.toFixed(2)}</span>
            <span>TP {signal.takeProfit.toFixed(2)}</span>
            <span>RR {signal.rr.toFixed(2)}</span>
            <span>Score {signal.score}</span>
          </>
        ) : (
          <span>{waitingMessage}</span>
        )}
      </div>
    </div>
  );
}

function ReasonList({ reasons }: { reasons: string[] }) {
  return (
    <section className="reason-list">
      {reasons.slice(0, 5).map((reason, index) => (
        <p key={`${reason}-${index}`}>{reason}</p>
      ))}
    </section>
  );
}

function LevelRow({ level }: { level: ContextLevel }) {
  return (
    <div className="level-row">
      <span>{level.timeframe}</span>
      <strong>{level.type}</strong>
      <span>{level.price.toFixed(2)}</span>
      <small>strength {level.strength}</small>
    </div>
  );
}

function formatPrice(value: number | null) {
  return value === null ? "-" : value.toFixed(2);
}

function AuditSection({
  title,
  rows
}: {
  title: string;
  rows: Array<[string, string | number | boolean]>;
}) {
  return (
    <section className="audit-section">
      <h3>{title}</h3>
      <div className="audit-grid">
        {rows.map(([label, value]) => (
          <div className="audit-row" key={label}>
            <span className="audit-label">{label}</span>
            <span className={typeof value === "boolean" ? `audit-value status-${value}` : "audit-value"}>
              {String(value)}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
