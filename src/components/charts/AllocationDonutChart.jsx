'use client';

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Card } from '@/components/common/Card';
import { Modal } from '@/components/common/Modal';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { formatCurrency, formatPercent, HIDDEN_AMOUNT } from '@/utils/format';
import { AllocationSliceDetails } from './AllocationSliceDetails';
import { RingSlices, sliceColor } from './RingSlices';
import styles from './AllocationDonutChart.module.css';

// A slice that knows what it is made of opens in a drawer
const canOpen = (seg) => Boolean(seg?.parts?.length || seg?.folded?.length);

export function AllocationDonutChart({
  byAssetClass = [],
  byBrokerage = [],
  byCurrency = [],
  bySector = [],
  currency = 'CAD',
  assetLabel = 'By asset class',
  // Set when the surrounding dialog already supplies the title and frame.
  embedded = false,
  defaultDimension = 'asset',
  title = 'Asset allocation',
}) {
  const { hideBalances } = usePreferences();
  const formatAmount = (value, options) =>
    hideBalances ? HIDDEN_AMOUNT : formatCurrency(value, currency, options);
  const [dimension, setDimension] = useState(defaultDimension);
  const [activeIndex, setActiveIndex] = useState(null);
  // The slice opened in the drawer (by label, so it survives a change of figures)
  const [openLabel, setOpenLabel] = useState(null);

  const activeItems =
    dimension === 'sector' && bySector.length > 0
      ? bySector
      : dimension === 'brokerage'
        ? byBrokerage
        : dimension === 'currency'
          ? byCurrency
          : byAssetClass;

  const total = activeItems.reduce((sum, item) => sum + Number(item.value || 0), 0);

  const rawTenths = activeItems.map((item) =>
    total > 0 ? (Number(item.value || 0) / total) * 1000 : 0,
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

  const segments = activeItems.map((item, index) => ({
    ...item,
    index,
    share: total > 0 ? Number(item.value || 0) / total : 0,
    sharePct: floorTenths[index] / 10,
    color: sliceColor(index),
  }));

  const selector = (
    <FilterPillDropdown
      ariaLabel="Allocation breakdown dimension"
      isActive={dimension !== 'asset'}
      value={dimension}
      options={[
        { value: 'asset', label: assetLabel },
        ...(bySector.length > 0 ? [{ value: 'sector', label: 'By sector' }] : []),
        { value: 'brokerage', label: 'By brokerage' },
        { value: 'currency', label: 'By currency' },
      ]}
      onChange={(val) => {
        setDimension(val);
        setActiveIndex(null);
        setOpenLabel(null);
      }}
    />
  );

  const opened = segments.find((seg) => seg.label === openLabel) || null;
  const drawer = (
    <Modal
      open={Boolean(opened)}
      onClose={() => setOpenLabel(null)}
      title={opened ? opened.label : ''}
      drawer
    >
      {opened && (
        <AllocationSliceDetails
          slice={opened}
          total={total}
          format={(value) => formatAmount(value)}
          withUnderlying={dimension === 'asset'}
        />
      )}
    </Modal>
  );

  const content = (
    <div className={styles.content}>
      {drawer}
      {segments.length === 0 || total <= 0 ? (
        <div className={styles.empty}>No holdings available to compute allocation.</div>
      ) : (
        <div className={`${styles.layout} ${embedded ? styles.layoutEmbedded : ''}`}>
          <div className={styles.donutWrap}>
            <svg
              viewBox="0 0 164 164"
              className={styles.donutSvg}
              role="img"
              aria-label="Allocation donut chart"
            >
              <RingSlices
                slices={segments}
                cx={82}
                cy={82}
                radius={62}
                activeIndex={activeIndex}
                onActiveChange={setActiveIndex}
                onSelect={(arc) => {
                  if (canOpen(segments[arc.index])) setOpenLabel(segments[arc.index].label);
                }}
              />
            </svg>
            <div className={styles.centerLabel}>
              <span className={`${styles.centerAmount} tabular-nums`}>
                {formatAmount(
                  activeIndex !== null && segments[activeIndex]
                    ? segments[activeIndex].value
                    : total,
                  { compact: total >= 1000000 },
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
            {segments.map((seg) => {
              const openable = canOpen(seg);
              const Row = openable ? 'button' : 'div';
              return (
                <Row
                  key={`${seg.label}-${seg.index}`}
                  {...(openable
                    ? {
                        type: 'button',
                        onClick: () => setOpenLabel(seg.label),
                        'aria-label': `${seg.label}: show what's in it`,
                      }
                    : {})}
                  className={`${styles.row} ${openable ? styles.rowButton : ''} ${
                    activeIndex === seg.index ? styles.rowActive : ''
                  }`}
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
                  <span className={`${styles.val} tabular-nums`}>{formatAmount(seg.value)}</span>
                  {openable && (
                    <ChevronRight size={14} className={styles.chevron} aria-hidden="true" />
                  )}
                </Row>
              );
            })}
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
    <Card title={title} actions={selector}>
      {content}
    </Card>
  );
}
