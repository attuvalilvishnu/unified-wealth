'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import styles from './HeldByFunds.module.css';

const PAGE = 10;

const shortDate = (iso) => {
  if (!iso) return null;
  const dt = new Date(`${iso}T12:00:00`);
  return Number.isNaN(dt.getTime())
    ? null
    : dt.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });
};

/** The major ETFs that hold a stock, with the stock's share of each, biggest first. */
export default function HeldByFunds({ symbol, displaySymbol }) {
  const [state, setState] = useState({ symbol: null, data: null, failed: false });
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    if (!symbol) return undefined;
    let cancelled = false;
    const controller = new AbortController();
    fetch(`/api/instruments/${encodeURIComponent(symbol)}/held-by`, { signal: controller.signal })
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
  const funds = (!loading && state.data?.funds) || [];
  const checked = state.data?.checked;
  const top = funds[0]?.weightPct || 1;

  return (
    <section className={styles.section} aria-labelledby="held-by-title">
      <div className={styles.head}>
        <h2 id="held-by-title" className={styles.title}>
          ETFs that hold {displaySymbol}
          {funds.length > 0 && ` (${funds.length})`}
        </h2>
      </div>

      {loading ? (
        <p className={styles.note} role="status">
          Looking through major ETFs… The first look each day can take up to a minute.
        </p>
      ) : state.failed ? (
        <p className={styles.note}>The ETFs that hold it could not be read just now.</p>
      ) : funds.length === 0 ? (
        <p className={styles.note}>
          None of the {checked} major ETFs checked here hold {displaySymbol}.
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
                      {row.weightPct.toFixed(2)}%
                    </span>
                  </td>
                  <td className={`${styles.num} ${styles.asOf}`}>
                    {row.sameAs
                      ? `${shortDate(row.asOf) || '—'} (as ${row.sameAs})`
                      : shortDate(row.asOf) || 'Latest'}
                  </td>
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
            fund&apos;s latest holdings: the SEC filing for US funds (dated, often a month or two
            back), and the fund company&apos;s list for Canadian ones. VFV tracks the S&amp;P 500 as
            VOO does, so VOO&apos;s list stands for it.
          </p>
        </>
      )}
    </section>
  );
}
