'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { formatCurrency, formatPercent } from '@/utils/format';
import styles from './ValueChart.module.css';

// The same file is used in unifiedwealth-trading and unified-wealth.
const DAY_MS = 86_400_000;
const RANGES = [
  { id: '1w', label: '1W', name: '1 week', days: 7 },
  { id: '1m', label: '1M', name: '1 month', days: 30 },
  { id: '1y', label: '1Y', name: '1 year', days: 365 },
];
const HEIGHT = 240;
const PAD = { top: 12, right: 12, bottom: 26, left: 78 };

const subscribe = () => () => {};
/** Times are shown in the reader's own time zone, which the server does not know. */
export const useInBrowser = () => useSyncExternalStore(subscribe, () => true, () => false);

export function formatTime(at) {
  return new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(at));
}

export function valueTicks(min, max, count = 4) {
  const span = max - min || Math.abs(max) * 0.02 || 1;
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? 10 * power;
  const first = Math.floor(min / step);
  const last = Math.max(Math.ceil(max / step), first + 1);
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

function Plot({ points, currency, hidden, label }) {
  const box = useRef(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState(null);

  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  const times = points.map((p) => new Date(p.at).getTime());
  const values = points.map((p) => p.value);
  const last = points.length - 1;
  const ticks = valueTicks(Math.min(...values), Math.max(...values));
  const decimals = ticks[1] - ticks[0] < 1 ? 2 : 0;
  const plotWidth = Math.max(width - PAD.left - PAD.right, 10);
  const span = times[last] - times[0];
  const x = (t) => PAD.left + (span ? ((t - times[0]) / span) * plotWidth : plotWidth / 2);
  const y = (v) => PAD.top + (1 - (v - ticks[0]) / (ticks.at(-1) - ticks[0])) * (HEIGHT - PAD.top - PAD.bottom);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(times[i]).toFixed(1)} ${y(p.value).toFixed(1)}`).join('');
  const labels = span ? Math.min(Math.max(2, Math.floor(plotWidth / 130)), 6) : 1;
  const timeTicks = Array.from({ length: labels }, (_, i) => times[0] + (labels > 1 ? (i / (labels - 1)) * span : 0));
  const axisTime = new Intl.DateTimeFormat(
    'en-CA',
    span < 2 * DAY_MS ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' }
  );
  const index = active === null ? null : Math.min(active, last);
  const point = index === null ? null : points[index];
  const marker = index ?? last;
  const money = (v) => (hidden ? '••••' : formatCurrency(v, currency));

  const onPointer = (event) => {
    const left = event.currentTarget.getBoundingClientRect().left;
    const at = event.clientX - left;
    let nearest = 0;
    times.forEach((t, i) => {
      if (Math.abs(x(t) - at) < Math.abs(x(times[nearest]) - at)) nearest = i;
    });
    setActive(nearest);
  };
  const onKeyDown = (event) => {
    if (event.key === 'Escape') setActive(null);
    const from = index ?? last;
    const next = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(Math.min(last, Math.max(0, next)));
  };

  return (
    <div
      ref={box}
      className={styles.chart}
      role="group"
      tabIndex={0}
      aria-label={`${label}. Use the left and right arrow keys to read each saved value.`}
      onPointerMove={onPointer}
      onPointerDown={onPointer}
      onPointerLeave={() => setActive(null)}
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
    >
      <svg width={width} height={HEIGHT} aria-hidden="true">
        {ticks.map((t) => (
          <g key={t}>
            <line className={styles.grid} x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} />
            <text className={styles.axis} x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
              {hidden ? '••••' : t.toLocaleString('en-CA', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}
            </text>
          </g>
        ))}
        {timeTicks.map((t, i) => (
          <text
            key={t}
            className={styles.axis}
            x={x(t)}
            y={HEIGHT - 6}
            textAnchor={labels === 1 ? 'middle' : i === 0 ? 'start' : i === labels - 1 ? 'end' : 'middle'}
          >
            {axisTime.format(new Date(t))}
          </text>
        ))}
        {point && <line className={styles.crosshair} x1={x(times[index])} x2={x(times[index])} y1={PAD.top} y2={HEIGHT - PAD.bottom} />}
        <path className={styles.line} d={path} />
        <circle className={styles.dot} cx={x(times[marker])} cy={y(points[marker].value)} r={4} />
      </svg>
      <div className="sr-only" aria-live="polite">
        {point && `${formatTime(point.at)}: ${money(point.value)}`}
      </div>
      {point && (
        <div
          className={styles.tooltip}
          aria-hidden="true"
          style={x(times[index]) > width / 2 ? { right: width - x(times[index]) + 10 } : { left: x(times[index]) + 10 }}
        >
          <strong>{money(point.value)}</strong>
          <span>{formatTime(point.at)}</span>
        </div>
      )}
    </div>
  );
}

/** @param {{ points: { at: string, value: number }[], currency: string, hidden?: boolean }} props oldest first */
export function ValueChart({ points, currency, hidden = false }) {
  const [rangeId, setRangeId] = useState('1m');
  const inBrowser = useInBrowser();
  if (!inBrowser) return <div className={styles.placeholder} />;
  if (points.length === 0) return <p className={styles.note}>No account value has been saved yet.</p>;

  const range = RANGES.find((r) => r.id === rangeId);
  const end = new Date(points.at(-1).at).getTime();
  const shown = points.filter((p) => end - new Date(p.at).getTime() <= range.days * DAY_MS);
  const change = shown[0].value ? (shown.at(-1).value / shown[0].value - 1) * 100 : null;

  return (
    <div>
      <div className={styles.head}>
        <p className={styles.change}>
          {shown.length > 1 && change !== null
            ? `${formatPercent(change, { signed: true })} since ${formatTime(shown[0].at)}`
            : 'One value saved so far. A line appears after the next one.'}
        </p>
        <div className={styles.ranges} role="group" aria-label="History range">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              className={styles.range}
              aria-pressed={rangeId === r.id}
              aria-label={r.name}
              onClick={() => setRangeId(r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
      <Plot points={shown} currency={currency} hidden={hidden} label={`Paper account value, ${shown.length} saved ${shown.length === 1 ? 'value' : 'values'}`} />
      <p className={styles.note}>
        Values are saved about once an hour, only while the trading dashboard is open. Straight stretches can be gaps.
      </p>
    </div>
  );
}
