'use client';

import { useMemo, useState } from 'react';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import styles from './PortfolioRingChart.module.css';

const RING_PALETTE = [
  '#2dd4bf', // Teal
  '#38bdf8', // Sky Blue
  '#818cf8', // Indigo
  '#fbbf24', // Amber
  '#b197fc', // Lavender
];

/**
 * Portfolio-style Donut Ring with floating callout pills (Top 4 + OTHER).
 * Percentage-only safe: never displays dollar values.
 */
export function PortfolioRingChart({
  items = [],
  centerTitle = '100%',
  centerSubtitle = 'Allocation',
  showInstrumentLogos = false,
  ariaLabel = 'Portfolio allocation ring chart',
}) {
  const [hoveredSlice, setHoveredSlice] = useState(null);

  const ringGeometry = useMemo(() => {
    const cleaned = (Array.isArray(items) ? items : [])
      .map((item) => ({
        label: String(item?.label || item?.name || '').trim(),
        rawTicker: item?.rawTicker || item?.ticker || item?.label || item?.name || '',
        assetType: item?.assetType || 'Other',
        securityName: item?.securityName || item?.label || item?.name || '',
        pct: Number(item?.pct ?? item?.weightPct ?? 0),
      }))
      .filter((item) => item.label && Number.isFinite(item.pct) && item.pct > 0)
      .sort((a, b) => b.pct - a.pct);

    const total = cleaned.reduce((sum, item) => sum + item.pct, 0);
    if (total <= 0) return null;

    const MAX_MAIN_SLICES = 4;
    const rawSlices = cleaned.slice(0, MAX_MAIN_SLICES).map((item, idx) => ({
      ...item,
      sharePct: (item.pct / total) * 100,
      color: RING_PALETTE[idx % RING_PALETTE.length],
    }));

    if (cleaned.length > MAX_MAIN_SLICES) {
      const otherPct = cleaned
        .slice(MAX_MAIN_SLICES)
        .reduce((sum, item) => sum + item.pct, 0);
      if (otherPct > 0) {
        rawSlices.push({
          label: 'OTHER',
          rawTicker: 'OTHER',
          assetType: 'Other',
          securityName: 'Other',
          pct: otherPct,
          sharePct: (otherPct / total) * 100,
          color: '#b197fc',
          isOther: true,
        });
      }
    }

    const cx = 200;
    const cy = 190;
    const r = 122;
    const circumference = 2 * Math.PI * r;
    const gapDeg = rawSlices.length > 1 ? 2.4 : 0;
    const gapLen = (gapDeg / 360) * circumference;

    let cumulativeShare = 0;
    const slices = rawSlices.map((s, index) => {
      const share = s.pct / total;
      const rawLen = share * circumference;
      const strokeLength = Math.max(2, rawLen - gapLen);
      const midDeg = -90 + (cumulativeShare + share / 2) * 360;
      const midRad = (midDeg * Math.PI) / 180;
      const dashOffset = -cumulativeShare * circumference - gapLen / 2;
      cumulativeShare += share;

      const pillRadius = r + 24;
      const pillX = cx + Math.cos(midRad) * pillRadius;
      const pillY = cy + Math.sin(midRad) * pillRadius;

      return {
        ...s,
        index,
        strokeLength,
        dashOffset,
        pillLeftPct: (pillX / 400) * 100,
        pillTopPct: (pillY / 380) * 100,
      };
    });

    return {
      cx,
      cy,
      r,
      circumference,
      slices,
    };
  }, [items]);

  if (!ringGeometry) {
    return null;
  }

  const activeSlice =
    hoveredSlice !== null && ringGeometry.slices[hoveredSlice]
      ? ringGeometry.slices[hoveredSlice]
      : null;

  return (
    <div className={styles.ringContainer}>
      <svg
        viewBox="0 0 400 380"
        className={styles.ringSvg}
        role="img"
        aria-label={ariaLabel}
      >
        <g transform={`rotate(-90 ${ringGeometry.cx} ${ringGeometry.cy})`}>
          {ringGeometry.slices.map((slice) => (
            <circle
              key={`${slice.label}-${slice.index}`}
              cx={ringGeometry.cx}
              cy={ringGeometry.cy}
              r={ringGeometry.r}
              fill="none"
              stroke={slice.color}
              strokeWidth={hoveredSlice === slice.index ? 26 : 22}
              strokeDasharray={`${slice.strokeLength} ${ringGeometry.circumference}`}
              strokeDashoffset={slice.dashOffset}
              className={styles.ringSegment}
              onMouseEnter={() => setHoveredSlice(slice.index)}
              onMouseLeave={() => setHoveredSlice(null)}
              onClick={() =>
                setHoveredSlice((prev) => (prev === slice.index ? null : slice.index))
              }
            />
          ))}
        </g>
      </svg>

      {ringGeometry.slices.map((slice) => (
        <button
          key={`pill-${slice.label}-${slice.index}`}
          type="button"
          className={`${styles.floatingPill} ${
            hoveredSlice === slice.index ? styles.floatingPillActive : ''
          }`}
          style={{
            left: `${slice.pillLeftPct}%`,
            top: `${slice.pillTopPct}%`,
          }}
          onMouseEnter={() => setHoveredSlice(slice.index)}
          onMouseLeave={() => setHoveredSlice(null)}
          onClick={() =>
            setHoveredSlice((prev) => (prev === slice.index ? null : slice.index))
          }
        >
          {showInstrumentLogos && !slice.isOther ? (
            <InstrumentLogo
              symbol={slice.rawTicker || slice.label}
              assetType={slice.assetType}
              securityName={slice.securityName || slice.label}
              size={24}
              className={styles.pillAvatar}
            />
          ) : (
            <span
              className={styles.pillAvatar}
              style={{
                backgroundColor: `${slice.color}22`,
                color: slice.color,
              }}
            >
              {slice.label.slice(0, 4).toUpperCase()}
            </span>
          )}
          <span className="tabular-nums">{slice.pct.toFixed(1)}%</span>
        </button>
      ))}

      <div className={styles.ringCenter}>
        <span className={`${styles.centerTotal} tabular-nums`}>
          {activeSlice ? `${activeSlice.pct.toFixed(1)}%` : centerTitle}
        </span>
        <span className={styles.centerSubLabel}>
          {activeSlice ? activeSlice.label : centerSubtitle}
        </span>
      </div>
    </div>
  );
}
