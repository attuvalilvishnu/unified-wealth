'use client';

import { useState } from 'react';
import { Card } from '@/components/common/Card';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { formatCurrency, formatPercent, HIDDEN_AMOUNT } from '@/utils/format';
import styles from './AllocationDonutChart.module.css';

const PALETTE = [
  '#10b981', // Emerald
  '#3b82f6', // Blue
  '#8b5cf6', // Purple
  '#f59e0b', // Amber
  '#06b6d4', // Cyan
  '#ec4899', // Rose
  '#4cd964', // Lime
  '#f97316', // Orange
  '#a5b4fc', // Indigo
  '#64748b', // Slate
];

export function AllocationDonutChart({
  byAssetClass = [],
  byBrokerage = [],
  byCurrency = [],
  bySector = [],
  currency = 'CAD',
  assetLabel = 'By Asset Class',
  // Set when the surrounding dialog already supplies the title and frame.
  embedded = false,
}) {
  const { hideBalances } = usePreferences();
  const formatAmount = (value, options) =>
    hideBalances ? HIDDEN_AMOUNT : formatCurrency(value, currency, options);
  const [dimension, setDimension] = useState('asset');
  const [activeIndex, setActiveIndex] = useState(null);

  const activeItems =
    dimension === 'sector' && bySector.length > 0
      ? bySector
      : dimension === 'brokerage'
        ? byBrokerage
        : dimension === 'currency'
          ? byCurrency
          : byAssetClass;

  const total = activeItems.reduce((sum, item) => sum + Number(item.value || 0), 0);

  const radius = 62;
  const circumference = 2 * Math.PI * radius;

  const rawTenths = activeItems.map((item) =>
    total > 0 ? (Number(item.value || 0) / total) * 1000 : 0
  );
  const floorTenths = rawTenths.map((v) => Math.floor(v));
  let remTenths = total > 0 ? 1000 - floorTenths.reduce((a, b) => a + b, 0) : 0;
  const orderByFrac = rawTenths
    .map((v, i) => ({ i, frac: v - floorTenths[i] }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < orderByFrac.length && remTenths > 0; k += 1) {
    floorTenths[orderByFrac[k].i] += 1;
    remTenths -= 1;
  }

  const segments = activeItems.reduce((acc, item, index) => {
    const share = total > 0 ? Number(item.value || 0) / total : 0;
    const prevOffset = acc.length > 0 ? acc[acc.length - 1].nextOffset : 0;
    const strokeLength = share * circumference;
    acc.push({
      ...item,
      index,
      sharePct: floorTenths[index] / 10,
      color: PALETTE[index % PALETTE.length],
      strokeLength,
      dashOffset: -prevOffset,
      nextOffset: prevOffset + strokeLength,
    });
    return acc;
  }, []);

  const selector = (
    <FilterPillDropdown
      ariaLabel="Allocation breakdown dimension"
      isActive={dimension !== 'asset'}
      value={dimension}
      options={[
        { value: 'asset', label: assetLabel },
        ...(bySector.length > 0 ? [{ value: 'sector', label: 'By Sector' }] : []),
        { value: 'brokerage', label: 'By Brokerage' },
        { value: 'currency', label: 'By Currency' },
      ]}
      onChange={(val) => {
        setDimension(val);
        setActiveIndex(null);
      }}
    />
  );

  const content = (
    <div className={styles.content}>
      {segments.length === 0 || total <= 0 ? (
        <div className={styles.empty}>No holdings available to compute allocation.</div>
      ) : (
        <div className={`${styles.layout} ${embedded ? styles.layoutEmbedded : ''}`}>
          <div className={styles.donutWrap}>
            <svg viewBox="0 0 164 164" className={styles.donutSvg} role="img" aria-label="Allocation donut chart">
              <circle
                cx="82"
                cy="82"
                r={radius}
                fill="none"
                stroke="var(--bg-surface-subtle)"
                strokeWidth="18"
              />
              {segments.map((seg) => (
                <circle
                  key={`${seg.label}-${seg.index}`}
                  cx="82"
                  cy="82"
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={activeIndex === seg.index ? 22 : 18}
                  strokeDasharray={`${seg.strokeLength} ${circumference}`}
                  strokeDashoffset={seg.dashOffset}
                  onMouseEnter={() => setActiveIndex(seg.index)}
                  onMouseLeave={() => setActiveIndex(null)}
                />
              ))}
            </svg>
            <div className={styles.centerLabel}>
              <span className={`${styles.centerAmount} tabular-nums`}>
                {formatAmount(
                  activeIndex !== null && segments[activeIndex]
                    ? segments[activeIndex].value
                    : total,
                  { compact: total >= 1000000 }
                )}
              </span>
              <span className={styles.centerCaption}>
                {activeIndex !== null && segments[activeIndex]
                  ? segments[activeIndex].label
                  : `Total (${currency})`}
              </span>
            </div>
          </div>

          <div className={styles.rows}>
            {segments.map((seg) => (
              <div
                key={`${seg.label}-${seg.index}`}
                className={`${styles.row} ${activeIndex === seg.index ? styles.rowActive : ''}`}
                onMouseEnter={() => setActiveIndex(seg.index)}
                onMouseLeave={() => setActiveIndex(null)}
              >
                <div className={styles.labelCell}>
                  <span
                    className={styles.dot}
                    style={{ backgroundColor: seg.color }}
                    aria-hidden="true"
                  />
                  <span className={styles.name}>{seg.label}</span>
                </div>
                <span className={`${styles.pct} tabular-nums`}>
                  {formatPercent(seg.sharePct, { decimals: 1 })}
                </span>
                <span className={`${styles.val} tabular-nums`}>
                  {formatAmount(seg.value)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  if (embedded) {
    return (
      <div>
        <div className={styles.embeddedActions}>{selector}</div>
        {content}
      </div>
    );
  }

  return (
    <Card title="Asset Allocation" actions={selector}>
      {content}
    </Card>
  );
}
