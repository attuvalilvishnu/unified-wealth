'use client';

import { useId, useRef, useState } from 'react';
import styles from './ProjectionChart.module.css';

const HEIGHT = 200;

/** Value and money put in, year by year. Point or drag along it to read a year. */
export function ProjectionChart({ schedule = [], goal = 0, formatAmount, hidden = false }) {
  const [active, setActive] = useState(null);
  const plotRef = useRef(null);
  const gradientId = useId();
  const years = Math.max(1, schedule.length - 1);
  const top = Math.max(1, goal > 0 ? goal : 0, ...schedule.map((row) => row.endingBalance));
  const x = (year) => (year / years) * 100;
  const y = (value) => HEIGHT - (Math.max(0, value) / top) * (HEIGHT - 8);
  const line = (field) =>
    schedule.map((row, i) => `${i ? 'L' : 'M'}${x(row.year)},${y(row[field])}`).join(' ');
  const valueLine = line('endingBalance');
  const row = schedule[active ?? years] || schedule.at(-1);

  const readYear = (clientX) => {
    const box = plotRef.current?.getBoundingClientRect();
    if (!box?.width) return;
    setActive(Math.round(Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * years));
  };

  if (!row) return null;
  return (
    <figure className={styles.chart}>
      <div className={styles.readout} aria-live="polite">
        <span className={styles.year}>Year {row.year}</span>
        <span>
          <i className={styles.keyValue} aria-hidden="true" />
          Value <strong className="tabular-nums">{formatAmount(row.endingBalance)}</strong>
        </span>
        <span>
          <i className={styles.keyPutIn} aria-hidden="true" />
          Put in <strong className="tabular-nums">{formatAmount(row.cumulativeContributions)}</strong>
        </span>
      </div>

      <div
        ref={plotRef}
        className={styles.plot}
        onPointerDown={(e) => readYear(e.clientX)}
        onPointerMove={(e) => readYear(e.clientX)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
      >
        {!hidden &&
          [0.5, 1].map((share) => (
            <span
              key={share}
              className={styles.gridLabel}
              style={{ top: `${(y(top * share) / HEIGHT) * 100}%` }}
            >
              {formatAmount(top * share)}
            </span>
          ))}
        <svg
          viewBox={`0 0 100 ${HEIGHT}`}
          preserveAspectRatio="none"
          className={styles.svg}
          role="img"
          aria-label={`Value grows to ${formatAmount(schedule.at(-1).endingBalance)} in ${years} years, from ${formatAmount(schedule.at(-1).cumulativeContributions)} put in`}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--slice-1)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--slice-1)" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {[0.5, 1].map((share) => (
            <line
              key={share}
              x1="0"
              x2="100"
              y1={y(top * share)}
              y2={y(top * share)}
              className={styles.grid}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <path d={`${valueLine} L100,${HEIGHT} L0,${HEIGHT} Z`} fill={`url(#${gradientId})`} />
          <path d={line('cumulativeContributions')} className={styles.putIn} vectorEffect="non-scaling-stroke" />
          <path d={valueLine} className={styles.value} vectorEffect="non-scaling-stroke" />
          {goal > 0 && (
            <line
              x1="0"
              x2="100"
              y1={y(goal)}
              y2={y(goal)}
              className={styles.goal}
              vectorEffect="non-scaling-stroke"
            />
          )}
          <line
            x1={x(row.year)}
            x2={x(row.year)}
            y1="0"
            y2={HEIGHT}
            className={styles.cursor}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span
          className={`${styles.dot} ${styles.dotValue}`}
          style={{ left: `${x(row.year)}%`, top: `${(y(row.endingBalance) / HEIGHT) * 100}%` }}
        />
        <span
          className={`${styles.dot} ${styles.dotPutIn}`}
          style={{
            left: `${x(row.year)}%`,
            top: `${(y(row.cumulativeContributions) / HEIGHT) * 100}%`,
          }}
        />
        {goal > 0 && !hidden && (
          <span className={styles.goalLabel} style={{ top: `${(y(goal) / HEIGHT) * 100}%` }}>
            Goal
          </span>
        )}
      </div>
      <div className={styles.axis} aria-hidden="true">
        <span>Now</span>
        <span>{Math.round(years / 2)}y</span>
        <span>{years}y</span>
      </div>
    </figure>
  );
}
