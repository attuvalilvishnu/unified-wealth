'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Card } from '@/components/common/Card';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { getAvailableChartRanges } from '@/lib/market/analyseMetrics';
import { useCompactViewport } from '@/lib/hooks/useCompactViewport';
import { computePerformanceMetrics } from '@/lib/portfolio/calculator';
import { formatCurrency, formatPercent, formatShortDate } from '@/utils/format';
import styles from './PerformanceAreaChart.module.css';

const BENCHMARKS = [
  { value: 'NONE', label: 'No Benchmark' },
  { value: 'VOO', label: 'VOO (S&P 500)' },
  { value: 'XEQT.TO', label: 'XEQT.TO' },
  { value: 'QQQM', label: 'QQQM (Nasdaq)' },
];

const TIMEFRAME_DEFS = [
  { value: '1W', label: '1W', days: 7 },
  { value: '1M', label: '1M', days: 30 },
  { value: '3M', label: '3M', days: 90 },
  { value: '6M', label: '6M', days: 180 },
  { value: '1Y', label: '1Y', days: 365 },
  { value: 'ALL', label: 'ALL', days: null },
];

function filterByTimeframe(series, timeframe) {
  if (!Array.isArray(series) || series.length === 0) return [];
  if (timeframe === 'ALL') return series;

  const latestDate = new Date(series[series.length - 1].snapshotDate);
  const cutoff = new Date(latestDate);
  if (timeframe === '1W') cutoff.setDate(cutoff.getDate() - 7);
  else if (timeframe === '1M') cutoff.setMonth(cutoff.getMonth() - 1);
  else if (timeframe === '3M') cutoff.setMonth(cutoff.getMonth() - 3);
  else if (timeframe === '6M') cutoff.setMonth(cutoff.getMonth() - 6);
  else if (timeframe === '1Y') cutoff.setFullYear(cutoff.getFullYear() - 1);

  const filtered = series.filter((pt) => new Date(pt.snapshotDate) >= cutoff);
  return filtered.length >= 2 ? filtered : series;
}

export function PerformanceAreaChart({
  snapshots = [],
  transactions = [],
  fxRate = null,
  currency = 'CAD',
  isSample = false,
}) {
  const [timeframe, setTimeframe] = useState('1Y');
  const [benchmark, setBenchmark] = useState('NONE');
  const [benchmarkCache, setBenchmarkCache] = useState({});
  const [hoverIndex, setHoverIndex] = useState(null);
  const isCompact = useCompactViewport(640);
  const touchRef = useRef({ x: 0, y: 0, scrubbing: false, lastTouchAt: 0 });
  const gradientId = useId();

  useEffect(() => {
    if (benchmark === 'NONE' || benchmarkCache[benchmark]) {
      return undefined;
    }
    let cancelled = false;
    fetch(`/api/instruments/${encodeURIComponent(benchmark)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        const hist = Array.isArray(data?.history) ? data.history : [];
        setBenchmarkCache((prev) => ({ ...prev, [benchmark]: hist }));
      })
      .catch(() => {
        if (!cancelled) {
          setBenchmarkCache((prev) => ({ ...prev, [benchmark]: [] }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [benchmark, benchmarkCache]);

  const benchmarkHistory = benchmark === 'NONE' ? null : benchmarkCache[benchmark] || null;

  const availableTimeframes = useMemo(() => {
    const avail = getAvailableChartRanges(TIMEFRAME_DEFS, snapshots, {
      dateField: 'snapshotDate',
      hasIntraday: false,
    });
    return avail.length > 0 ? avail.map((r) => r.value) : ['ALL'];
  }, [snapshots]);

  const effectiveTimeframe = availableTimeframes.includes(timeframe)
    ? timeframe
    : availableTimeframes[availableTimeframes.length - 1] || 'ALL';

  const filteredSnapshots = useMemo(
    () => filterByTimeframe(snapshots, effectiveTimeframe),
    [snapshots, effectiveTimeframe]
  );

  const metrics = useMemo(
    () =>
      computePerformanceMetrics({
        snapshots: filteredSnapshots,
        transactions,
        currency,
        usdToCadRate: fxRate?.rate || null,
      }),
    [filteredSnapshots, transactions, currency, fxRate]
  );

  const points = useMemo(() => {
    const basePoints = filteredSnapshots.map((item) => ({
      date: item.snapshotDate,
      value: currency === 'USD' ? Number(item.totalValueUsd) : Number(item.totalValueCad),
      invested:
        item.totalInvestedCad !== null && item.totalInvestedCad !== undefined
          ? currency === 'USD' && item.fxRateUsed
            ? Number(item.totalInvestedCad) / Number(item.fxRateUsed)
            : Number(item.totalInvestedCad)
          : null,
      benchmarkValue: null,
    }));

    if (
      benchmark !== 'NONE' &&
      Array.isArray(benchmarkHistory) &&
      benchmarkHistory.length > 0 &&
      basePoints.length >= 2
    ) {
      const findCloseOnOrBefore = (targetDate) => {
        let best = null;
        for (const h of benchmarkHistory) {
          if (h.date <= targetDate) best = h.close;
          else break;
        }
        return best ?? benchmarkHistory[0]?.close ?? null;
      };

      const startPortfolio = basePoints[0].value;
      const startClose = findCloseOnOrBefore(String(basePoints[0].date).slice(0, 10));
      if (startPortfolio > 0 && startClose > 0) {
        return basePoints.map((pt) => {
          const close = findCloseOnOrBefore(String(pt.date).slice(0, 10));
          return {
            ...pt,
            benchmarkValue: close ? startPortfolio * (close / startClose) : null,
          };
        });
      }
    }

    return basePoints;
  }, [filteredSnapshots, currency, benchmark, benchmarkHistory]);

  const chartGeometry = useMemo(() => {
    if (points.length < 2) return null;

    const width = isCompact ? 380 : 680;
    const height = 220;
    const padLeft = isCompact ? 48 : 58;
    const padRight = isCompact ? 10 : 14;
    const padTop = 16;
    const padBottom = 26;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const values = points.flatMap((p) =>
      p.benchmarkValue !== null ? [p.value, p.benchmarkValue] : [p.value]
    );
    const minRaw = Math.min(...values);
    const maxRaw = Math.max(...values);
    const span = maxRaw - minRaw || Math.max(maxRaw * 0.1, 1000);
    const yMin = Math.max(0, minRaw - span * 0.14);
    const yMax = maxRaw + span * 0.12;
    const yRange = yMax - yMin || 1;

    const coords = points.map((pt, idx) => {
      const x = padLeft + (idx / (points.length - 1)) * plotW;
      const y = padTop + (1 - (pt.value - yMin) / yRange) * plotH;
      const benchmarkY =
        pt.benchmarkValue !== null
          ? padTop + (1 - (pt.benchmarkValue - yMin) / yRange) * plotH
          : null;
      return { ...pt, x, y, benchmarkY };
    });

    const linePath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(' ');

    const hasBenchmarkLine = coords.every((c) => c.benchmarkY !== null);
    const benchmarkPath = hasBenchmarkLine
      ? coords
          .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.benchmarkY.toFixed(1)}`)
          .join(' ')
      : null;

    const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(
      padTop + plotH
    ).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const val = yMin + t * yRange;
      const y = padTop + (1 - t) * plotH;
      return { value: val, y };
    });

    const xTickIndices =
      coords.length <= 4
        ? coords.map((_, i) => i)
        : isCompact
          ? [0, Math.floor((coords.length - 1) / 2), coords.length - 1]
          : [
              0,
              Math.floor((coords.length - 1) * 0.33),
              Math.floor((coords.length - 1) * 0.66),
              coords.length - 1,
            ];

    return {
      width,
      height,
      padTop,
      padBottom,
      padLeft,
      padRight,
      plotH,
      coords,
      linePath,
      benchmarkPath,
      areaPath,
      yTicks,
      xTickIndices,
    };
  }, [points, isCompact]);

  const activeIdx =
    hoverIndex !== null && chartGeometry
      ? Math.min(Math.max(hoverIndex, 0), chartGeometry.coords.length - 1)
      : chartGeometry
        ? chartGeometry.coords.length - 1
        : null;

  const activePoint =
    chartGeometry && activeIdx !== null ? chartGeometry.coords[activeIdx] : null;
  const firstPoint = chartGeometry ? chartGeometry.coords[0] : null;
  const changePct =
    activePoint && firstPoint && firstPoint.value > 0
      ? ((activePoint.value - firstPoint.value) / firstPoint.value) * 100
      : null;

  const timeframeControl = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', maxWidth: '100%' }}>
      <FilterPillDropdown
        prefix="vs:"
        ariaLabel="Compare with benchmark"
        value={benchmark}
        options={BENCHMARKS}
        onChange={setBenchmark}
      />
      <div className={styles.timeframeGroup} role="group" aria-label="Performance timeframe">
        {availableTimeframes.map((tf) => (
          <button
            key={tf}
            type="button"
            className={`${styles.tfBtn} ${effectiveTimeframe === tf ? styles.tfBtnActive : ''}`}
            onClick={() => {
              setTimeframe(tf);
              setHoverIndex(null);
            }}
          >
            {tf}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <Card
      title="Portfolio Performance"
      subtitle={
        isSample
          ? 'Sample portfolio value history (includes deposits & market movement)'
          : 'Portfolio market value over stored daily snapshots'
      }
      actions={timeframeControl}
    >
      {!chartGeometry ? (
        <div className={styles.insufficient}>
          <strong>Insufficient historical snapshots</strong>
          <span>
            Portfolio performance charts appear once at least 2 daily snapshots are stored. Sync an
            account or import historical data to start tracking snapshots.
          </span>
        </div>
      ) : (
        <div className={styles.wrapper}>
          <div className={styles.chartBox}>
            <svg
              viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
              className={styles.svg}
              role="img"
              aria-label="Portfolio performance area chart"
              onMouseLeave={() => setHoverIndex(null)}
              onMouseMove={(e) => {
                if (Date.now() - touchRef.current.lastTouchAt < 600) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = ((e.clientX - rect.left) / rect.width) * chartGeometry.width;
                let closest = 0;
                let minDist = Infinity;
                chartGeometry.coords.forEach((c, idx) => {
                  const d = Math.abs(c.x - relX);
                  if (d < minDist) {
                    minDist = d;
                    closest = idx;
                  }
                });
                setHoverIndex(closest);
              }}
              onTouchStart={(e) => {
                const touch = e.touches?.[0];
                if (!touch) return;
                touchRef.current = {
                  x: touch.clientX,
                  y: touch.clientY,
                  scrubbing: false,
                  lastTouchAt: Date.now(),
                };
              }}
              onTouchMove={(e) => {
                const touch = e.touches?.[0];
                if (!touch) return;
                if (!touchRef.current.scrubbing) {
                  const dx = Math.abs(touch.clientX - touchRef.current.x);
                  const dy = Math.abs(touch.clientY - touchRef.current.y);
                  if (dy > 6 && dy >= dx) return;
                  if (dx > 6 && dx > dy) {
                    touchRef.current.scrubbing = true;
                  } else {
                    return;
                  }
                }
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = ((touch.clientX - rect.left) / rect.width) * chartGeometry.width;
                let closest = 0;
                let minDist = Infinity;
                chartGeometry.coords.forEach((c, idx) => {
                  const d = Math.abs(c.x - relX);
                  if (d < minDist) {
                    minDist = d;
                    closest = idx;
                  }
                });
                setHoverIndex(closest);
              }}
              onTouchEnd={() => {
                touchRef.current.scrubbing = false;
                touchRef.current.lastTouchAt = Date.now();
                setHoverIndex(null);
              }}
              onTouchCancel={() => {
                touchRef.current.scrubbing = false;
                touchRef.current.lastTouchAt = Date.now();
                setHoverIndex(null);
              }}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart-stroke)" stopOpacity="0.34" />
                  <stop offset="100%" stopColor="var(--chart-stroke)" stopOpacity="0.0" />
                </linearGradient>
              </defs>

              {chartGeometry.yTicks.map((tick) => (
                <g key={tick.y}>
                  <line
                    x1={chartGeometry.padLeft}
                    y1={tick.y}
                    x2={chartGeometry.width - chartGeometry.padRight}
                    y2={tick.y}
                    stroke="var(--chart-grid)"
                    strokeWidth="1"
                  />
                  <text
                    x={chartGeometry.padLeft - 8}
                    y={tick.y + 4}
                    textAnchor="end"
                    className={styles.axisLabel}
                    suppressHydrationWarning
                  >
                    {formatCurrency(tick.value, currency, { compact: true })}
                  </text>
                </g>
              ))}

              {chartGeometry.xTickIndices.map((idx) => {
                const pt = chartGeometry.coords[idx];
                return (
                  <text
                    key={`${pt.date}-${idx}`}
                    x={pt.x}
                    y={chartGeometry.height - 6}
                    textAnchor={
                      idx === 0
                        ? 'start'
                        : idx === chartGeometry.coords.length - 1
                          ? 'end'
                          : 'middle'
                    }
                    className={styles.axisLabel}
                    suppressHydrationWarning
                  >
                    {formatShortDate(pt.date)}
                  </text>
                );
              })}

              <path d={chartGeometry.areaPath} fill={`url(#${gradientId})`} />
              {chartGeometry.benchmarkPath && (
                <path
                  d={chartGeometry.benchmarkPath}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="1.8"
                  strokeDasharray="5 4"
                  strokeLinecap="round"
                />
              )}
              <path
                d={chartGeometry.linePath}
                fill="none"
                stroke="var(--chart-stroke)"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {activePoint && (
                <g>
                  <line
                    x1={activePoint.x}
                    y1={chartGeometry.padTop}
                    x2={activePoint.x}
                    y2={chartGeometry.padTop + chartGeometry.plotH}
                    stroke="var(--border-strong)"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                  />
                  <circle
                    cx={activePoint.x}
                    cy={activePoint.y}
                    r="6"
                    fill="var(--accent-emerald-bg)"
                    stroke="var(--chart-stroke)"
                    strokeWidth="2.5"
                  />
                </g>
              )}
            </svg>

            {hoverIndex !== null && activePoint && (
              <div
                className={styles.tooltip}
                style={
                  activeIdx !== null && activeIdx >= chartGeometry.coords.length / 2
                    ? { left: '68px', right: 'auto' }
                    : { right: '12px', left: 'auto' }
                }
              >
                <div className={styles.tooltipDate}>{formatShortDate(activePoint.date)}</div>
                <div className={`${styles.tooltipValue} tabular-nums`}>
                  {formatCurrency(activePoint.value, currency)}
                </div>
                {changePct !== null && (
                  <div
                    className={`${styles.tooltipDelta} tabular-nums ${
                      changePct >= 0 ? styles.positive : styles.negative
                    }`}
                  >
                    {changePct >= 0 ? '↑' : '↓'} {formatPercent(Math.abs(changePct))} ({timeframe}{' '}
                    growth)
                  </div>
                )}
                {activePoint.invested !== null && (
                  <div className={`${styles.tooltipMeta} tabular-nums`}>
                    Invested: {formatCurrency(activePoint.invested, currency)}
                  </div>
                )}
                {activePoint.benchmarkValue !== null && firstPoint?.value > 0 && (
                  <div className={`${styles.tooltipMeta} tabular-nums`} style={{ color: '#f59e0b' }}>
                    {benchmark}:{' '}
                    {formatPercent(
                      ((activePoint.benchmarkValue - firstPoint.value) / firstPoint.value) * 100,
                      { signed: true, decimals: 1 }
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
          <p className={styles.footnote}>
            {metrics.investmentReturnPct !== null ? (
              <>
                {timeframe} portfolio growth:{' '}
                <strong>{formatPercent(metrics.portfolioGrowthPct, { signed: true })}</strong> · Est.
                market return (net of cash flows):{' '}
                <strong>{formatPercent(metrics.investmentReturnPct, { signed: true })}</strong>
              </>
            ) : (
              'Note: Snapshot growth reflects both net deposits/withdrawals and market price changes.'
            )}
          </p>
        </div>
      )}
    </Card>
  );
}
