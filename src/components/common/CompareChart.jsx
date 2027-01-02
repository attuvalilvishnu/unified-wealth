'use client';

import { useEffect, useId, useRef, useState } from 'react';
import styles from './ComparePreview.module.css';

// At least this tall; beside the details it fills the card to their height
const MIN_HEIGHT = 220;
const PAD = { top: 12, right: 12, bottom: 24, left: 52 };

const SHORT = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const LONG = new Intl.DateTimeFormat('en-CA', { month: 'short', year: 'numeric', timeZone: 'UTC' });

const TIME = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });

/** A date under the chart: the time on 1D, the day within a year, the month and year past that. */
function tickLabel(date, longPeriod, intraday) {
  if (intraday) {
    const at = new Date(date);
    return Number.isNaN(at.getTime()) ? String(date) : TIME.format(at);
  }
  const day = new Date(`${String(date).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return String(date);
  return (longPeriod ? LONG : SHORT).format(day);
}

/** How big the chart's box is, so the drawing is made at that size and its text stays legible. */
function useSize() {
  const ref = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const node = ref.current;
    // Not in every browser (nor in tests): the chart then waits for a size.
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: Math.round(entry.contentRect.width),
        height: Math.round(entry.contentRect.height),
      }),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}

/**
 * Each pick's line from the same start, as % return or as $10k grown (`mode` 'pct' or 'growth'),
 * like the compare page's chart. `comparison` comes from buildAlignedComparisonSeries. `hover` is
 * the point under the pointer, kept by the caller so the figures above the chart follow it; no
 * box is drawn over the lines.
 */
export function CompareChart({
  comparison,
  colors,
  mode = 'pct',
  longPeriod = false,
  intraday = false,
  hover = null,
  onHover,
  description,
  // One line only: the ground under it lightly shaded in its colour (the quick view's chart)
  area = false,
}) {
  const [boxRef, { width, height }] = useSize();
  const shadeId = `shade-${useId().replace(/:/g, '')}`;
  const { dates, series } = comparison;
  const chartHeight = Math.max(MIN_HEIGHT, height);
  const valueOf = (p) => (mode === 'growth' ? p.growth10k : p.pctReturn);
  const base = mode === 'growth' ? 10000 : 0;

  let chart = null;
  if (width > 0 && dates.length > 1 && series.length > 0) {
    const plotW = width - PAD.left - PAD.right;
    const plotH = chartHeight - PAD.top - PAD.bottom;
    const values = series.flatMap((s) => s.points.map(valueOf));
    let minY = Math.min(base, ...values);
    let maxY = Math.max(base, ...values);
    const span = maxY - minY || 1;
    minY -= span * 0.08;
    maxY += span * 0.08;
    const toX = (i) => PAD.left + (i / (dates.length - 1)) * plotW;
    const toY = (v) => PAD.top + plotH - ((v - minY) / (maxY - minY)) * plotH;
    // Three dates under a phone-wide chart, five on wider ones, so the labels never run together
    const gaps = width < 480 ? 2 : 4;
    const tickAt = [
      ...new Set(
        Array.from({ length: gaps + 1 }, (_, n) => Math.round((n / gaps) * (dates.length - 1))),
      ),
    ];
    // Enough decimals that a small move (a day's) still reads as different steps
    const range = maxY - minY;
    const decimals = range < 0.8 ? 2 : range < 8 ? 1 : 0;
    const pctLabel = (value) => {
      const shown = Number(value.toFixed(decimals));
      return `${shown > 0 ? '+' : ''}${(shown === 0 ? 0 : shown).toFixed(decimals)}%`;
    };
    chart = {
      plotW,
      grid: [0, 0.25, 0.5, 0.75, 1].map((t) => {
        const value = minY + t * (maxY - minY);
        return {
          y: toY(value),
          label:
            mode === 'growth' ? `$${Math.round(value).toLocaleString('en-CA')}` : pctLabel(value),
        };
      }),
      baseY: toY(base),
      lines: series.map((s) => ({
        symbol: s.symbol,
        points: s.points.map((p, i) => ({ x: toX(i), y: toY(valueOf(p)) })),
      })),
      ticks: tickAt.map((i, n) => ({
        x: toX(i),
        label: tickLabel(dates[i], longPeriod, intraday),
        anchor: n === 0 ? 'start' : n === tickAt.length - 1 ? 'end' : 'middle',
      })),
    };
  }

  const pickAt = (clientX, rect) => {
    if (!chart || rect.width <= 0 || !onHover) return;
    const ratio = (clientX - rect.left - PAD.left) / chart.plotW;
    onHover(Math.round(Math.max(0, Math.min(1, ratio)) * (dates.length - 1)));
  };

  const hovered =
    chart && hover !== null
      ? chart.lines
          .map((line) => ({ symbol: line.symbol, ...line.points[hover] }))
          .filter((p) => p.x !== undefined)
      : [];

  return (
    <div ref={boxRef} className={styles.chartBox}>
      {chart ? (
        <svg
          width={width}
          height={chartHeight}
          viewBox={`0 0 ${width} ${chartHeight}`}
          role="img"
          aria-label={description}
          onMouseMove={(e) => pickAt(e.clientX, e.currentTarget.getBoundingClientRect())}
          onMouseLeave={() => onHover?.(null)}
          onTouchMove={(e) =>
            e.touches[0] && pickAt(e.touches[0].clientX, e.currentTarget.getBoundingClientRect())
          }
          onTouchEnd={() => onHover?.(null)}
        >
          {chart.grid.map((tick) => (
            <g key={tick.label + tick.y}>
              <line
                x1={PAD.left}
                x2={width - PAD.right}
                y1={tick.y}
                y2={tick.y}
                stroke="var(--chart-grid)"
              />
              <text
                x={PAD.left - 8}
                y={tick.y + 4}
                textAnchor="end"
                fill="var(--text-muted)"
                fontSize="11"
              >
                {tick.label}
              </text>
            </g>
          ))}
          <line
            x1={PAD.left}
            x2={width - PAD.right}
            y1={chart.baseY}
            y2={chart.baseY}
            stroke="var(--border-strong)"
            strokeDasharray="4 4"
          />
          {area && chart.lines.length === 1 && chart.lines[0].points.length > 1 && (
            <>
              <defs>
                <linearGradient id={shadeId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" style={{ stopColor: colors[chart.lines[0].symbol], stopOpacity: 0.22 }} />
                  <stop offset="100%" style={{ stopColor: colors[chart.lines[0].symbol], stopOpacity: 0 }} />
                </linearGradient>
              </defs>
              <path
                d={`${chart.lines[0].points
                  .map((p, i) => `${i ? 'L' : 'M'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
                  .join(' ')} L ${chart.lines[0].points.at(-1).x.toFixed(1)} ${(chartHeight - PAD.bottom).toFixed(1)} L ${chart.lines[0].points[0].x.toFixed(1)} ${(chartHeight - PAD.bottom).toFixed(1)} Z`}
                fill={`url(#${shadeId})`}
                stroke="none"
              />
            </>
          )}
          {chart.lines.map((line) => (
            <path
              key={line.symbol}
              d={line.points
                .map((p, i) => `${i ? 'L' : 'M'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
                .join(' ')}
              fill="none"
              stroke={colors[line.symbol]}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
          {chart.ticks.map((tick) => (
            <text
              key={tick.label + tick.x}
              x={tick.x}
              y={chartHeight - 6}
              textAnchor={tick.anchor}
              fill="var(--text-muted)"
              fontSize="11"
            >
              {tick.label}
            </text>
          ))}
          {hovered.length > 0 && (
            <>
              <line
                x1={hovered[0].x}
                x2={hovered[0].x}
                y1={PAD.top}
                y2={chartHeight - PAD.bottom}
                stroke="var(--border-strong)"
                strokeDasharray="3 3"
              />
              {hovered.map((p) => (
                <circle
                  key={p.symbol}
                  cx={p.x}
                  cy={p.y}
                  r="5"
                  fill={colors[p.symbol]}
                  stroke="var(--bg-surface)"
                  strokeWidth="2"
                />
              ))}
            </>
          )}
        </svg>
      ) : (
        <p className={styles.chartNote}>{width > 0 ? 'Loading prices…' : ''}</p>
      )}
    </div>
  );
}
