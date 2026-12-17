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
  showFloatingPills = true,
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

    const { items: baseSlices } = rawSlices.reduce(
      (acc, s, index) => {
        const share = s.pct / total;
        const rawLen = share * circumference;
        const strokeLength = Math.max(2, rawLen - gapLen);
        const midDeg = -90 + (acc.cum + share / 2) * 360;
        const dashOffset = -acc.cum * circumference - gapLen / 2;
        acc.items.push({
          ...s,
          index,
          strokeLength,
          dashOffset,
          midDeg,
        });
        acc.cum += share;
        return acc;
      },
      { cum: 0, items: [] }
    );

    // Enforce minimum angular spacing between adjacent pill callouts so small slices never overlap
    const minGapDeg = baseSlices.length > 1 ? Math.min(28, 300 / baseSlices.length) : 0;
    const adjustedDegs = baseSlices.map((s) => s.midDeg);
    for (let i = 1; i < adjustedDegs.length; i += 1) {
      if (adjustedDegs[i] - adjustedDegs[i - 1] < minGapDeg) {
        adjustedDegs[i] = adjustedDegs[i - 1] + minGapDeg;
      }
    }

    const slices = baseSlices.map((s, i) => {
      const pillRad = (adjustedDegs[i] * Math.PI) / 180;
      const pillRadius = r + 24;
      const pillX = cx + Math.cos(pillRad) * pillRadius;
      const pillY = cy + Math.sin(pillRad) * pillRadius;

      return {
        ...s,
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

      {showFloatingPills &&
        ringGeometry.slices.map((slice) => (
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

      {!showFloatingPills && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: '6px 10px',
            marginTop: 10,
            width: '100%',
          }}
        >
          {ringGeometry.slices.map((slice) => (
            <button
              key={`leg-${slice.label}-${slice.index}`}
              type="button"
              onMouseEnter={() => setHoveredSlice(slice.index)}
              onMouseLeave={() => setHoveredSlice(null)}
              onClick={() =>
                setHoveredSlice((prev) => (prev === slice.index ? null : slice.index))
              }
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
                padding: '5px 8px',
                borderRadius: 8,
                border:
                  hoveredSlice === slice.index
                    ? `1px solid ${slice.color}`
                    : '1px solid var(--border-subtle)',
                background: 'var(--bg-surface-elevated)',
                color: 'var(--text-primary)',
                fontSize: 12,
                cursor: 'pointer',
                minWidth: 0,
              }}
            >
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 999,
                    backgroundColor: slice.color,
                    flexShrink: 0,
                  }}
                />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {slice.label}
                </span>
              </span>
              <span className="tabular-nums" style={{ fontWeight: 600, flexShrink: 0 }}>
                {slice.pct.toFixed(1)}%
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
