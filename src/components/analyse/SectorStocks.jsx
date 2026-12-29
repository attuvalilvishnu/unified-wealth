'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { holdingLabel } from '@/lib/market/holdingLabel';
import { loadHoldings } from '@/lib/market/holdingsLoader';
import { commonHoldings } from '@/lib/market/commonHoldings';
import styles from './SectorStocks.module.css';

const STEP = 10;

function FundSector({ inst, sector }) {
  const [state, setState] = useState({ loading: true, data: null });
  const [count, setCount] = useState(STEP);

  useEffect(() => {
    let alive = true;
    loadHoldings(inst.symbol).then((data) => alive && setState({ loading: false, data }));
    return () => {
      alive = false;
    };
  }, [inst.symbol]);

  const label = inst.displaySymbol || inst.symbol;
  if (state.loading) {
    return (
      <div className={styles.fund}>
        <h4>{label}</h4>
        <p className={styles.note}>
          <Loader2 size={13} className={styles.spin} aria-hidden="true" /> Loading its holdings…
        </p>
      </div>
    );
  }
  if (!state.data) {
    return (
      <div className={styles.fund}>
        <h4>{label}</h4>
        <p className={styles.note}>
          Its full list is not published in a form the app can read, so its stocks cannot be shown.
        </p>
      </div>
    );
  }

  const rows = state.data.holdings
    .filter((row) => row.sector === sector)
    .sort((a, b) => b.weightPct - a.weightPct);
  const total = rows.reduce((sum, row) => sum + row.weightPct, 0);
  const shown = rows.slice(0, count);
  const left = rows.length - shown.length;

  return (
    <div className={styles.fund}>
      <h4>
        {label}
        <span className={styles.count}>
          {rows.length.toLocaleString('en-CA')} stocks · {total.toFixed(1)}% of it
        </span>
      </h4>
      {rows.length === 0 ? (
        <p className={styles.note}>None in this sector.</p>
      ) : (
        <ol className={`${styles.list} tabular-nums`}>
          {shown.map((row, i) => {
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
                  {holdingLabel(row).name && <small>{holdingLabel(row).name}</small>}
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
    </div>
  );
}

/**
 * The sector's stocks every fund holds, each fund's weight side by side, biggest shared first;
 * 10 at a time. Nothing when a fund's full list cannot be read (its own panel says so).
 */
function SectorCommon({ instruments, sector }) {
  const [lists, setLists] = useState(null);
  const [count, setCount] = useState(STEP);
  const symbolsKey = instruments.map((inst) => inst.symbol).join('|');

  useEffect(() => {
    let alive = true;
    const symbols = symbolsKey.split('|');
    Promise.all(symbols.map((symbol) => loadHoldings(symbol))).then((all) => {
      if (alive) setLists(all.map((data, i) => ({ symbol: symbols[i], holdings: data?.holdings })));
    });
    return () => {
      alive = false;
    };
  }, [symbolsKey]);

  if (!lists || lists.some((fund) => !fund.holdings?.length)) return null;
  const { rows: all } = commonHoldings(lists);
  const rows = all.filter((row) => row.sector === sector);
  const shared = rows.reduce((sum, row) => sum + row.shared, 0);
  const shown = rows.slice(0, count);
  const left = rows.length - shown.length;
  const label = (symbol) => {
    const inst = instruments.find((item) => item.symbol === symbol);
    return inst?.displaySymbol || symbol;
  };
  const both = instruments.length === 2 ? 'both' : `all ${instruments.length}`;

  return (
    <div className={styles.common} aria-label={`${sector} stocks held by ${both}`}>
      <h4>
        Held by {both}
        <span className={styles.count}>
          {rows.length.toLocaleString('en-CA')} {rows.length === 1 ? 'stock' : 'stocks'}
          {rows.length > 0 && ` · ${shared.toFixed(1)}% in common`}
        </span>
      </h4>
      {rows.length === 0 ? (
        <p className={styles.note}>No stock in this sector is in {both}.</p>
      ) : (
        <table className={`${styles.commonTable} tabular-nums`}>
          <thead>
            <tr>
              <th scope="col">Stock</th>
              {lists.map((fund) => (
                <th key={fund.symbol} scope="col" className={styles.num}>
                  {label(fund.symbol)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const name = (
                <span className={styles.commonName}>
                  <InstrumentLogo
                    symbol={row.link || row.symbol || row.name}
                    assetType="Equity"
                    securityName={row.name}
                    size={22}
                  />
                  <span className={styles.name}>
                    <strong>{holdingLabel(row).title}</strong>
                    {holdingLabel(row).name && <small>{holdingLabel(row).name}</small>}
                  </span>
                </span>
              );
              return (
                <tr key={row.key}>
                  <th scope="row">
                    {row.link ? (
                      <Link
                        href={`/positions/${encodeURIComponent(row.link)}`}
                        className={styles.commonLink}
                      >
                        {name}
                      </Link>
                    ) : (
                      name
                    )}
                  </th>
                  {lists.map((fund) => (
                    <td key={fund.symbol} className={styles.num}>
                      {row.weights[fund.symbol].toFixed(2)}%
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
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
    </div>
  );
}

/**
 * The stocks in one sector, fund by fund, from each fund's full list of holdings (loaded when a
 * sector is first opened). A stock's weight is its share of the fund.
 */
export function SectorStocks({ sector, instruments }) {
  return (
    <div className={styles.wrap} aria-label={`${sector} stocks in each fund`}>
      {instruments.length > 1 && <SectorCommon instruments={instruments} sector={sector} />}
      <div className={styles.funds}>
        {instruments.map((inst) => (
          <FundSector key={inst.symbol} inst={inst} sector={sector} />
        ))}
      </div>
      <p className={styles.note}>
        From each fund company’s full holdings list (the SEC for US funds). Sectors come from the
        fund company, or iShares’ classification when it gives none, so a few small holdings may be
        left out. The sector bars above come from the market data, so they can differ a little.
      </p>
    </div>
  );
}
