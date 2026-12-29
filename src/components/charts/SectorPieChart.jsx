'use client';

import { useMemo, useState } from 'react';
import { OTHER_SLICE_COLOR, RingSlices, sliceColor } from './RingSlices';
import styles from './SectorPieChart.module.css';

const COMPACT_ROWS = 6;

export function SectorPieChart({
  sectors = [],
  ariaLabel = 'Sector breakdown pie chart',
  compact = false,
  // Given, each sector's row can be pressed (to show its holdings); `selected` is the one open
  onSelect = null,
  selected = null,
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

    // The short list groups the small sectors as "Other", so the ring greys them too.
    const grouped = compact && cleaned.length > COMPACT_ROWS;
    const built = cleaned.map((item, index) => ({
      ...item,
      label: item.name,
      index,
      share: item.weightPct / sum,
      color: grouped && index >= COMPACT_ROWS ? OTHER_SLICE_COLOR : sliceColor(index),
    }));

    let legend = built;
    if (grouped) {
      const largest = built.slice(0, COMPACT_ROWS);
      const restWeight = built.slice(COMPACT_ROWS).reduce((acc, s) => acc + s.weightPct, 0);
      legend = [
        ...largest,
        {
          name: 'Other',
          weightPct: restWeight,
          index: -1,
          color: OTHER_SLICE_COLOR,
          isOther: true,
        },
      ];
    }

    return { segments: built, total: sum, compactLegend: legend };
  }, [sectors, compact]);

  if (segments.length === 0 || total <= 0) {
    return null;
  }

  const focused =
    activeIndex !== null && segments[activeIndex] ? segments[activeIndex] : segments[0];
  const displayRows = compact ? compactLegend : segments;

  return (
    <div className={compact ? styles.compactLayout : styles.layout}>
      <div className={compact ? styles.pieWrapCompact : styles.pieWrap}>
        <svg
          viewBox="0 0 180 180"
          className={`${styles.pieSvg} ${onSelect ? styles.pieSelectable : ''}`}
          role="img"
          aria-label={ariaLabel}
        >
          <RingSlices
            slices={segments}
            cx={90}
            cy={90}
            radius={68}
            activeIndex={activeIndex}
            onActiveChange={setActiveIndex}
            // A slice opens its sector's holdings, as its row below does
            onSelect={
              onSelect
                ? (arc) => {
                    setActiveIndex(arc.index);
                    onSelect(arc.name);
                  }
                : undefined
            }
          />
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
          const pressable = Boolean(onSelect) && !row.isOther;
          const Row = pressable ? 'button' : 'div';
          return (
            <Row
              key={`${row.name}-${row.index}`}
              {...(pressable
                ? {
                    type: 'button',
                    onClick: () => onSelect(row.name),
                    'aria-expanded': selected === row.name,
                    title: `See the holdings in ${row.name}`,
                  }
                : {})}
              className={`${compact ? styles.compactRow : styles.row} ${
                isHovered || (pressable && selected === row.name) ? styles.rowActive : ''
              } ${pressable ? styles.pressable : ''}`}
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
            </Row>
          );
        })}
      </div>
    </div>
  );
}
