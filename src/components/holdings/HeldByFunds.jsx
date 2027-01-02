'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import styles from './HeldByFunds.module.css';

const PAGE = 10;

// Where an ETF is listed: the TSX (.TO) or a US exchange
const isCanadianListing = (fund) => /\.(TO|NE|V)$/i.test(fund);
const LISTINGS = [
  { key: 'all', label: 'All' },
  { key: 'us', label: 'US' },
  { key: 'canada', label: 'Canada' },
];

const shortDate = (iso) => {
  if (!iso) return null;
  const dt = new Date(`${iso}T12:00:00`);
  return Number.isNaN(dt.getTime())
    ? null
    : dt.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });
};

/** When a fund's weight is from, and where from. */
function when(row) {
  return (
    <>
      {shortDate(row.asOf) || (row.topOnly ? 'Latest top 10' : 'Latest')}
      {row.source && (
        <span className={styles.sourceTag}>{row.source.replace(/ \(top 10\)$/, '')}</span>
      )}
    </>
  );
}

/** The major ETFs that hold a stock, with the stock's share of each, biggest first. */
export default function HeldByFunds({ symbol, displaySymbol }) {
  const [state, setState] = useState({ symbol: null, data: null, failed: false });
  const [shown, setShown] = useState(PAGE);
  const [listing, setListing] = useState('all');

  useEffect(() => {
    if (!symbol) return undefined;
    let cancelled = false;
    const controller = new AbortController();
    fetch(`/api/instruments/${encodeURIComponent(symbol)}/held-by?v=3`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null)
      .then((data) => {
        if (!cancelled) setState({ symbol, data, failed: !data });
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [symbol]);

  const loading = state.symbol !== symbol;
  const allFunds = (!loading && state.data?.funds) || [];
  const counts = {
    all: allFunds.length,
    canada: allFunds.filter((row) => isCanadianListing(row.fund)).length,
  };
  counts.us = counts.all - counts.canada;
  const funds =
    listing === 'all'
      ? allFunds
      : allFunds.filter((row) => isCanadianListing(row.fund) === (listing === 'canada'));
  const checked = state.data?.checked;
  const top = funds[0]?.weightPct || 1;

  return (
    <section className={styles.section} aria-labelledby="held-by-title">
      <div className={styles.head}>
        <h2 id="held-by-title" className={styles.title}>
          ETFs that hold {displaySymbol}
          {allFunds.length > 0 && ` (${allFunds.length})`}
        </h2>
        {allFunds.length > 0 && (
          <div className={styles.tabs} role="tablist" aria-label="Where the ETFs are listed">
            {LISTINGS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                role="tab"
                aria-selected={listing === opt.key}
                className={`${styles.tab} ${listing === opt.key ? styles.tabActive : ''}`}
                onClick={() => {
                  setListing(opt.key);
                  setShown(PAGE);
                }}
              >
                {opt.label} {counts[opt.key]}
              </button>
            ))}
          </div>
        )}
      </div>

      {loading ? (
        <p className={styles.note} role="status">
          Looking through major ETFs… The first look each day can take up to a minute.
        </p>
      ) : state.failed ? (
        <p className={styles.note}>The ETFs that hold it could not be read just now.</p>
      ) : allFunds.length === 0 ? (
        <p className={styles.note}>
          None of the {checked} major ETFs checked here hold {displaySymbol}.
        </p>
      ) : funds.length === 0 ? (
        <p className={styles.note}>
          None of the {listing === 'canada' ? 'Canadian' : 'US'}-listed ETFs checked here hold{' '}
          {displaySymbol}.
        </p>
      ) : (
        <>
          <table className={`${styles.table} tabular-nums`}>
            <thead>
              <tr>
                <th scope="col">ETF</th>
                <th scope="col" className={styles.num}>
                  Share of the ETF
                </th>
                <th scope="col" className={`${styles.num} ${styles.asOf}`}>
                  As of
                </th>
              </tr>
            </thead>
            <tbody>
              {funds.slice(0, shown).map((row) => (
                <tr key={row.fund}>
                  <td>
                    <Link
                      href={`/positions/${encodeURIComponent(row.fund)}`}
                      className={styles.fund}
                    >
                      <strong>{row.fund.replace(/\.TO$/, '')}</strong>
                      <span className={styles.fundName}>{row.name}</span>
                    </Link>
                  </td>
                  <td className={styles.num}>
                    <span className={styles.weight}>
                      <span className={styles.track} aria-hidden="true">
                        <span
                          className={styles.bar}
                          style={{ width: `${Math.max(4, (row.weightPct / top) * 100)}%` }}
                        />
                      </span>
                      <span className={styles.pct}>{row.weightPct.toFixed(2)}%</span>
                    </span>
                    {/* On a phone the date goes under the weight, in place of its own column */}
                    <span className={styles.whenUnder}>{when(row)}</span>
                  </td>
                  <td className={`${styles.num} ${styles.asOf}`}>{when(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {funds.length > shown && (
            <button type="button" className={styles.more} onClick={() => setShown((n) => n + PAGE)}>
              Show {Math.min(PAGE, funds.length - shown)} more
            </button>
          )}
          <p className={styles.source}>
            Out of {checked} major ETFs listed in Canada and the US. Each weight is from the
            fund&apos;s latest holdings: daily from iShares Canada and State Street (SPDR),
            Vanguard&apos;s latest list, and for other US funds their latest SEC filing (made each
            quarter, so a month or more back). BMO&apos;s site cannot be read, so its funds show
            only their top 10, from Yahoo Finance.
          </p>
        </>
      )}
    </section>
  );
}
