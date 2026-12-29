'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, X } from 'lucide-react';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { holdingLabel } from '@/lib/market/holdingLabel';
import { loadHoldings } from '@/lib/market/holdingsLoader';
import { countryName, regionOf } from '@/lib/market/regions';
import { formatShortDate } from '@/utils/format';
import styles from './GroupStocks.module.css';

const STEP = 10;
const isCash = (row) => /cash|money market/i.test(`${row.sector || ''} ${row.name || ''}`);

/**
 * The holdings in one sector or region of a fund, from its full list (loaded when first asked
 * for), biggest first, 10 at a time.
 */
export function GroupStocks({ symbol, kind, name, onClose }) {
  const [state, setState] = useState({ loading: true, data: null });
  const [count, setCount] = useState(STEP);
  const panelRef = useRef(null);

  // Opened from the chart above: bring the list into view, so it need not be scrolled to
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || typeof panel.scrollIntoView !== 'function') return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    panel.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }, []);

  useEffect(() => {
    let alive = true;
    loadHoldings(symbol).then((data) => alive && setState({ loading: false, data }));
    return () => {
      alive = false;
    };
  }, [symbol]);

  const head = (
    <div className={styles.head}>
      <h3>{name}</h3>
      <button type="button" className={styles.close} onClick={onClose} aria-label={`Close ${name}`}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );

  if (state.loading) {
    return (
      <section ref={panelRef} className={styles.panel} aria-label={`${name} holdings`}>
        {head}
        <p className={styles.note}>
          <Loader2 size={13} className={styles.spin} aria-hidden="true" /> Loading every holding…
        </p>
      </section>
    );
  }
  if (!state.data) {
    return (
      <section ref={panelRef} className={styles.panel} aria-label={`${name} holdings`}>
        {head}
        <p className={styles.note} role="status">
          The full list is not available for this fund: the fund company does not publish it in a
          form the app can read.
        </p>
      </section>
    );
  }

  const { data } = state;
  const rows = data.holdings
    .filter((row) => !isCash(row))
    .filter((row) => (kind === 'sector' ? row.sector === name : regionOf(row.country) === name))
    .sort((a, b) => b.weightPct - a.weightPct);
  const weight = rows.reduce((sum, row) => sum + row.weightPct, 0);
  const shown = rows.slice(0, count);
  const left = rows.length - shown.length;

  return (
    <section ref={panelRef} className={styles.panel} aria-label={`${name} holdings`}>
      {head}
      <p className={styles.note}>
        {rows.length.toLocaleString('en-CA')} {rows.length === 1 ? 'holding' : 'holdings'} ·{' '}
        {weight.toFixed(1)}% of the fund in {data.source}’s full list
        {data.asOf ? ` (as of ${formatShortDate(data.asOf)})` : ''}. The chart’s figure comes from
        the market data, so it can differ a little.
      </p>
      {rows.length === 0 ? (
        <p className={styles.note}>None of the fund’s holdings are listed under {name}.</p>
      ) : (
        <ol className={`${styles.list} tabular-nums`}>
          {shown.map((row, i) => {
            const extra =
              kind === 'sector'
                ? countryName(row.country)
                : [countryName(row.country), row.sector].filter(Boolean).join(' · ');
            const body = (
              <>
                <span className={styles.rank}>{i + 1}</span>
                <InstrumentLogo
                  symbol={row.link || row.symbol || row.name}
                  assetType="Equity"
                  securityName={row.name}
                  size={28}
                />
                <span className={styles.name}>
                  <strong>{holdingLabel(row).title}</strong>
                  <small>{[holdingLabel(row).name, extra].filter(Boolean).join(' · ')}</small>
                </span>
                <span className={styles.weight}>{row.weightPct.toFixed(2)}%</span>
              </>
            );
            return (
              <li key={`${row.symbol || ''}-${row.name}-${i}`}>
                {row.link ? (
                  <Link href={`/positions/${encodeURIComponent(row.link)}`} className={styles.row}>
                    {body}
                  </Link>
                ) : (
                  <div className={styles.row}>{body}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {rows.length > STEP && (
        <div className={styles.moreRow}>
          {left > 0 && (
            <button type="button" className={styles.more} onClick={() => setCount((n) => n + STEP)}>
              Show {Math.min(STEP, left)} more
            </button>
          )}
          {count > STEP && (
            <button type="button" className={styles.more} onClick={() => setCount(STEP)}>
              Show fewer
            </button>
          )}
          <span className={styles.count}>
            {shown.length.toLocaleString('en-CA')} of {rows.length.toLocaleString('en-CA')}
          </span>
        </div>
      )}
    </section>
  );
}
