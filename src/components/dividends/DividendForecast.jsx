'use client';

import { useEffect, useRef, useState } from 'react';
import { Card } from '@/components/common/Card';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { PositionLink } from '@/components/common/PositionLink';
import { RingSlices, hoverProps, sliceColor } from '@/components/charts/RingSlices';
import { formatPercent } from '@/utils/format';
import { ShowAllButton } from './ShowAllButton';
import styles from './DividendForecast.module.css';

export const FORECAST_PERIODS = [
  { value: 'day', label: 'Daily', per: 365, caption: 'a day' },
  { value: 'week', label: 'Weekly', per: 52, caption: 'a week' },
  { value: 'month', label: 'Monthly', per: 12, caption: 'a month' },
  { value: 'year', label: 'Yearly', per: 1, caption: 'a year' },
];
// v2: the ring now opens on Monthly, so a period saved before that is not carried over
const STORAGE_KEY = 'uw_dividend_forecast_period_v2';
const DEFAULT_PERIOD = 'month';
// Rows listed before "Show all"
const SHOWN = 5;
// A slice this small gets no label around the ring (it is still in the list).
const LABEL_MIN_SHARE = 0.03;
// The ring in a 300 × 300 box, and how far out its labels sit (as a share of the box).
const BOX = 300;
const RADIUS = 92;
const LABEL_AT = 0.41;
// Labels closer than this (as a share of the box) would overlap: the smaller one is left out.
const LABEL_GAP = 0.19;

/** Each paying holding as a ring slice, biggest first (grey after the eighth colour). */
export function forecastSlices(symbols) {
  const paying = (symbols || [])
    .filter((s) => Number(s?.expectedAnnual) > 0)
    .sort((a, b) => b.expectedAnnual - a.expectedAnnual);
  const total = paying.reduce((sum, s) => sum + Number(s.expectedAnnual), 0);
  if (total <= 0) return { slices: [], total: 0 };
  const slices = paying.map((s, index) => ({
    label: s.symbol,
    symbol: s.symbol,
    name: s.securityName || null,
    assetType: s.assetType,
    annual: Number(s.expectedAnnual),
    index,
    color: sliceColor(index),
  }));
  let start = 0;
  const placed = slices.map((s) => {
    const share = s.annual / total;
    // Halfway round its slice, from the top going clockwise: where its label goes
    const mid = (start + share / 2) * 2 * Math.PI;
    start += share;
    return {
      ...s,
      share,
      labelX: 0.5 + Math.sin(mid) * LABEL_AT,
      labelY: 0.5 - Math.cos(mid) * LABEL_AT,
    };
  });
  // Biggest first: a label is shown unless it would sit on one already shown
  const shown = [];
  for (const s of [...placed].sort((a, b) => b.share - a.share)) {
    if (s.share < LABEL_MIN_SHARE) continue;
    if (shown.some((o) => Math.hypot(o.labelX - s.labelX, o.labelY - s.labelY) < LABEL_GAP))
      continue;
    shown.push(s);
  }
  return {
    slices: placed.map((s) => ({ ...s, labelled: shown.includes(s) })),
    total,
  };
}

function savedPeriod() {
  if (typeof window === 'undefined') return DEFAULT_PERIOD;
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return FORECAST_PERIODS.some((p) => p.value === saved) ? saved : DEFAULT_PERIOD;
  } catch {
    return DEFAULT_PERIOD;
  }
}

const sharePct = (share) => formatPercent(share * 100, { decimals: share < 0.1 ? 1 : 0 });

/**
 * What the holdings pay in dividends a day, week, month or year, worked out from each one's
 * expected yearly dividend. A day, a week or a month is that year's average, not a pay date.
 * `summary`, when given, is shown at the top of the card (the page's totals), so the page needs
 * no separate heading repeating the same figures.
 */
export function DividendForecast({ symbols = [], formatAmount, summary = null, title = 'Dividend forecast' }) {
  const [period, setPeriod] = useState(savedPeriod);
  const [activeIndex, setActiveIndex] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const cardRef = useRef(null);
  const backToRing = useRef(false);
  // After "Show less" has made the list short again: bring the card back into view, below the
  // fixed top bar, when its top is now off the screen or under the bar.
  useEffect(() => {
    if (showAll || !backToRing.current) return;
    backToRing.current = false;
    // The whole card, title included
    const card = cardRef.current?.closest('section') || cardRef.current;
    if (!card) return;
    const bar =
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-height')) || 64;
    const top = card.getBoundingClientRect().top;
    if (top < bar + 8) {
      window.scrollTo?.({ top: window.scrollY + top - bar - 12, behavior: 'smooth' });
    }
  }, [showAll]);
  const { slices, total } = forecastSlices(symbols);
  if (slices.length === 0) return null;

  const chosen = FORECAST_PERIODS.find((p) => p.value === period) || FORECAST_PERIODS[0];
  const forPeriod = (annual) => annual / chosen.per;
  const active = activeIndex !== null ? slices[activeIndex] : null;
  const toggle = (index) => {
    setActiveIndex(activeIndex === index ? null : index);
    // A slice picked in the ring whose row is cut off opens the whole list
    if (index >= SHOWN) setShowAll(true);
  };

  const toggleShowAll = () => {
    backToRing.current = showAll;
    setShowAll(!showAll);
  };

  const choose = (value) => {
    setPeriod(value);
    try {
      window.localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // Remembered for this visit only
    }
  };

  return (
    <Card title={title} subtitle="Based on what you hold today">
      {summary}
      <div className={styles.content} ref={cardRef}>
        <div className={styles.layout}>
          <div className={styles.ringWrap}>
            <svg
              viewBox={`0 0 ${BOX} ${BOX}`}
              className={styles.ringSvg}
              role="img"
              aria-label="Dividend forecast by holding"
            >
              <RingSlices
                slices={slices}
                cx={BOX / 2}
                cy={BOX / 2}
                radius={RADIUS}
                activeIndex={activeIndex}
                onActiveChange={setActiveIndex}
                onSelect={(arc) => toggle(arc.index)}
              />
            </svg>

            {slices
              .filter((slice) => slice.labelled)
              .map((slice) => (
                <button
                  key={slice.label}
                  type="button"
                  className={`${styles.callout} ${activeIndex === slice.index ? styles.calloutActive : ''}`}
                  style={{ left: `${slice.labelX * 100}%`, top: `${slice.labelY * 100}%` }}
                  onClick={() => toggle(slice.index)}
                  aria-label={`${slice.label}: ${sharePct(slice.share)}`}
                  {...hoverProps(setActiveIndex, slice.index)}
                >
                  <InstrumentLogo symbol={slice.symbol} assetType={slice.assetType} size={22} />
                  <span className="tabular-nums">{sharePct(slice.share)}</span>
                </button>
              ))}

            <div className={styles.center}>
              <span className={`${styles.centerAmount} tabular-nums`}>
                {formatAmount(forPeriod(active ? active.annual : total))}
              </span>
              {active && <span className={styles.centerActive}>{active.label}</span>}
              <span className={styles.centerPicker}>
                <FilterPillDropdown
                  ariaLabel="Forecast period"
                  value={period}
                  options={FORECAST_PERIODS.map(({ value, label }) => ({ value, label }))}
                  onChange={choose}
                  align="left"
                  compact
                />
              </span>
              {chosen.per > 1 && <span className={styles.centerNote}>on average</span>}
            </div>
          </div>

          <div className={styles.list}>
            <div className={styles.listHead}>
              <span>Holding</span>
              <span className={styles.payoutHead}>Payout</span>
            </div>
            <ul className={styles.rows}>
              {(showAll ? slices : slices.slice(0, SHOWN)).map((slice) => {
                const body = (
                  <>
                    <span className={styles.logoWrap} style={{ '--slice': slice.color }}>
                      <InstrumentLogo
                        symbol={slice.symbol}
                        assetType={slice.assetType}
                        securityName={slice.name}
                        size={36}
                      />
                    </span>
                    <span className={styles.nameCell}>
                      <span className={styles.symbol}>{slice.label}</span>
                      {slice.name && <span className={styles.name}>{slice.name}</span>}
                    </span>
                    <span className={styles.valueCell}>
                      <span className={`${styles.amount} tabular-nums`}>
                        {formatAmount(forPeriod(slice.annual))}
                      </span>
                      <span className={`${styles.share} tabular-nums`}>
                        {formatPercent(slice.share * 100, { decimals: 2 })}
                      </span>
                    </span>
                  </>
                );
                const rowClass = `${styles.row} ${activeIndex === slice.index ? styles.rowActive : ''}`;
                return (
                  <li key={slice.label} {...hoverProps(setActiveIndex, slice.index)}>
                    <PositionLink ticker={slice.symbol} className={rowClass}>
                      {body}
                    </PositionLink>
                  </li>
                );
              })}
            </ul>
            <ShowAllButton
              total={slices.length}
              limit={SHOWN}
              open={showAll}
              onToggle={toggleShowAll}
            />
            <p className={`${styles.footer} tabular-nums`}>{formatAmount(total)} a year in all</p>
          </div>
        </div>
      </div>
    </Card>
  );
}
