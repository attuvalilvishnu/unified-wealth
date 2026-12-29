'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { holdingLabel } from '@/lib/market/holdingLabel';
import { commonHoldings } from '@/lib/market/commonHoldings';
import { loadHoldings } from '@/lib/market/holdingsLoader';
import styles from './SectorStocks.module.css';

const STEP = 10;

/**
 * The stocks every fund compared holds, from their full lists of holdings: each with its weight
 * in each fund, the biggest shared ones first, 10 at a time.
 */
export function CommonStocks({ instruments }) {
  const [loaded, setLoaded] = useState(null); // { [symbol]: data | null }
  const [count, setCount] = useState(STEP);
  const key = instruments.map((inst) => inst.symbol).join(',');

  useEffect(() => {
    let alive = true;
    Promise.all(instruments.map((inst) => loadHoldings(inst.symbol))).then((all) => {
      if (alive) setLoaded(Object.fromEntries(instruments.map((inst, i) => [inst.symbol, all[i]])));
    });
    return () => {
      alive = false;
    };
    // The funds, by their symbols
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const missing = loaded ? instruments.filter((inst) => !loaded[inst.symbol]) : [];
  const withLists = loaded ? instruments.filter((inst) => loaded[inst.symbol]) : [];
  const common = useMemo(
    () =>
      loaded && withLists.length >= 2
        ? commonHoldings(
            withLists.map((inst) => ({
              symbol: inst.symbol,
              holdings: loaded[inst.symbol].holdings,
            })),
          )
        : null,
    // withLists comes from loaded
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loaded],
  );

  if (!loaded) {
    return (
      <p className={styles.note}>
        <Loader2 size={13} className={styles.spin} aria-hidden="true" /> Loading each fund’s
        holdings…
      </p>
    );
  }
  const label = (inst) => inst.displaySymbol || inst.symbol;
  if (!common) {
    return (
      <p className={styles.note}>
        The full lists of {missing.map(label).join(' and ')} are not published in a form the app can
        read, so the stocks they share cannot be worked out.
      </p>
    );
  }

  const shown = common.rows.slice(0, count);
  const left = common.rows.length - shown.length;
  return (
    <div className={styles.wrap} aria-label="Stocks in common">
      <p className={styles.summary}>
        <strong>{common.rows.length.toLocaleString('en-CA')}</strong> stocks are in{' '}
        {withLists.length === 2 ? 'both' : `all ${withLists.length}`} ·{' '}
        <strong>{common.overlapPct.toFixed(1)}%</strong> overlap
        <span className={styles.count}>
          {' '}
          (the smaller weight of each shared stock, added up: how much of them is the same)
        </span>
      </p>
      {missing.length > 0 && (
        <p className={styles.note}>
          {missing.map(label).join(' and ')} left out: its full list is not available.
        </p>
      )}
      {common.rows.length === 0 ? (
        <p className={styles.note}>They hold no stock in common.</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={`${styles.table} tabular-nums`}>
            <thead>
              <tr>
                <th scope="col">Stock</th>
                {withLists.map((inst) => (
                  <th key={inst.symbol} scope="col" className={styles.num}>
                    {label(inst)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.key}>
                  <td>
                    {(() => {
                      const body = (
                        <>
                          <InstrumentLogo
                            symbol={row.link || row.symbol || row.name}
                            assetType="Equity"
                            securityName={row.name}
                            size={26}
                          />
                          <span className={styles.name}>
                            <strong>{holdingLabel(row).title}</strong>
                            <small>
                              {[holdingLabel(row).name, row.sector].filter(Boolean).join(' · ')}
                            </small>
                          </span>
                        </>
                      );
                      return row.link ? (
                        <Link
                          href={`/positions/${encodeURIComponent(row.link)}`}
                          className={styles.stock}
                        >
                          {body}
                        </Link>
                      ) : (
                        <span className={styles.stock}>{body}</span>
                      );
                    })()}
                  </td>
                  {withLists.map((inst) => (
                    <td key={inst.symbol} className={styles.num}>
                      {row.weights[inst.symbol].toFixed(2)}%
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {common.rows.length > STEP && (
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
            {shown.length.toLocaleString('en-CA')} of {common.rows.length.toLocaleString('en-CA')}
          </span>
        </div>
      )}
      <p className={styles.note}>
        From each fund company’s full holdings list (the SEC for US funds), matched by ticker, or by
        company name when a list gives no ticker.
      </p>
    </div>
  );
}
