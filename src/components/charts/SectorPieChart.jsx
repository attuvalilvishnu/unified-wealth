'use client';

import { useMemo, useState } from 'react';
import styles from './SectorPieChart.module.css';

export const SECTOR_PIE_PALETTE = [
  '#2dd4bf',
  '#b197fc',
  '#38bdf8',
  '#4cd964',
  '#fbbf24',
  '#fb7185',
  '#a5b4fc',
  '#f97316',
  '#14b8a6',
  '#94a3b8',
];

export function SectorPieChart({
  sectors = [],
  ariaLabel = 'Sector breakdown pie chart',
  compact = false,
  palette = SECTOR_PIE_PALETTE,
}) {
  const [activeIndex, setActiveIndex] = useState(null);

  const { segments, total, compactLegend } = useMemo(() => {
    const cleaned = (Array.isArray(sectors) ? sectors : [])
      .map((s) => ({
        name: String(s?.name || '').trim(),
        weightPct: Number(s?.weightPct || 0),
      }))
      .filter((s) => s.name && Number.isFinite(s.weightPct) && s.weightPct > 0)
      .sort((a, b) => b.weightPct - a.weightPct);

    const sum = cleaned.reduce((acc, item) => acc + item.weightPct, 0);
    if (sum <= 0) {
      return { segments: [], total: 0, compactLegend: [] };
    }

    const radius = 64;
    const circumference = 2 * Math.PI * radius;

    const built = cleaned.reduce((acc, item, index) => {
      const share = item.weightPct / sum;
      const prevOffset = acc.length > 0 ? acc[acc.length - 1].nextOffset : 0;
      const strokeLength = share * circumference;
      acc.push({
        ...item,
        index,
        sharePct: share * 100,
        color: palette[index % palette.length],
        strokeLength,
        dashOffset: -prevOffset,
        nextOffset: prevOffset + strokeLength,
      });
      return acc;
    }, []);

    let legend = built;
    if (compact && built.length > 6) {
      const top6 = built.slice(0, 6);
      const restWeight = built.slice(6).reduce((acc, s) => acc + s.weightPct, 0);
      legend = [
        ...top6,
        {
          name: 'Other',
          weightPct: restWeight,
          index: -1,
          color: '#64748b',
          isOther: true,
        },
      ];
    }

    return { segments: built, total: sum, compactLegend: legend };
  }, [sectors, compact, palette]);

  if (segments.length === 0 || total <= 0) {
    return null;
  }

  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  const focused =
    activeIndex !== null && segments[activeIndex] ? segments[activeIndex] : segments[0];
  const displayRows = compact ? compactLegend : segments;

  return (
    <div className={compact ? styles.compactLayout : styles.layout}>
      <div className={compact ? styles.pieWrapCompact : styles.pieWrap}>
        <svg
          viewBox="0 0 180 180"
          className={styles.pieSvg}
          role="img"
          aria-label={ariaLabel}
        >
          <circle
            cx="90"
            cy="90"
            r={radius}
            fill="none"
            stroke="var(--bg-surface-elevated)"
            strokeWidth="26"
          />
          {segments.map((seg) => {
            const isHovered = activeIndex === seg.index;
            return (
              <circle
                key={`${seg.name}-${seg.index}`}
                cx="90"
                cy="90"
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={isHovered ? 30 : 26}
                strokeDasharray={`${seg.strokeLength} ${circumference}`}
                strokeDashoffset={seg.dashOffset}
                className={styles.slice}
                onMouseEnter={() => setActiveIndex(seg.index)}
                onMouseLeave={() => setActiveIndex(null)}
              />
            );
          })}
        </svg>

        <div className={styles.centerLabel}>
          <span className={`${compact ? styles.centerPctCompact : styles.centerPct} tabular-nums`}>
            {focused.weightPct.toFixed(1)}%
          </span>
          <span className={styles.centerName} title={focused.name}>
            {focused.name}
          </span>
        </div>
      </div>

      <div className={compact ? styles.compactRows : styles.rows}>
        {displayRows.map((row) => {
          const isHovered = !row.isOther && activeIndex === row.index;
          return (
            <div
              key={`${row.name}-${row.index}`}
              className={`${compact ? styles.compactRow : styles.row} ${
                isHovered ? styles.rowActive : ''
              }`}
              onMouseEnter={() => {
                if (!row.isOther) setActiveIndex(row.index);
              }}
              onMouseLeave={() => {
                if (!row.isOther) setActiveIndex(null);
              }}
            >
              <div className={styles.labelRow}>
                <div className={styles.labelLeft}>
                  <span
                    className={styles.dot}
                    style={{ backgroundColor: row.color }}
                    aria-hidden="true"
                  />
                  <span className={styles.sectorName} title={row.name}>
                    {row.name}
                  </span>
                </div>
                <span className={`${styles.sectorPct} tabular-nums`}>
                  {row.weightPct.toFixed(1)}%
                </span>
              </div>

              {!compact && (
                <div className={styles.track}>
                  <div
                    className={styles.fill}
                    style={{
                      width: `${Math.min(100, row.weightPct)}%`,
                      backgroundColor: row.color,
                    }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
