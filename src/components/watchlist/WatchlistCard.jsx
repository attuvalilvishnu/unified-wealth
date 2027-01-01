'use client';

import Link from 'next/link';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import {
  CompareBar,
  CompareButton,
  PickMark,
  pickProps,
  useCompareSelect,
} from '@/components/common/CompareSelect';
import { formatCurrency, formatPercent, formatSymbol } from '@/utils/format';
import { useWatchlistRows } from './useWatchlistRows';
import styles from './WatchlistCard.module.css';

const SHOWN = 6;
const WIDTHS = { price: 'auto', today: '64px' };

// Your own order, today's biggest gain first, or by symbol.
function ranked(rows, sort) {
  if (sort === 'today') {
    return [...rows].sort((a, b) => (b.dayPct ?? -Infinity) - (a.dayPct ?? -Infinity));
  }
  if (sort === 'symbol') return [...rows].sort((a, b) => a.symbol.localeCompare(b.symbol));
  return rows;
}

/** The Watchlist on the Dashboard: the first few, with the figures picked in their order. */
export function WatchlistCard({ holdings, sort = 'list', columns = ['price', 'today'] }) {
  const rows = ranked(useWatchlistRows(holdings), sort);
  const template = ['minmax(0, 1fr)', ...columns.map((column) => WIDTHS[column])].join(' ');
  // Compare: tick two to five of the rows shown, as on the Positions card
  const compare = useCompareSelect();
  const tickerOf = (row) => row.holding?.ticker || row.symbol;
  const shown = rows.slice(0, SHOWN);
  return (
    <Card
      title="Watchlist"
      actions={
        <span className={styles.actions}>
          {shown.length >= 2 && <CompareButton select={compare} />}
          <Link href="/watchlist">
            <Button variant="secondary" size="sm" pill>
              {rows.length > SHOWN ? `View all (${rows.length})` : 'View all'}
            </Button>
          </Link>
        </span>
      }
    >
      {/* Today's prices: the summary opens on 1D */}
      <CompareBar select={compare} period="1D" />
      <ul className={styles.list} aria-label="Watchlist">
        {shown.map((row) => (
          <li key={row.symbol}>
            <Link
              href={row.href}
              className={`${styles.row} tabular-nums`}
              style={{ gridTemplateColumns: template }}
              {...pickProps(compare, tickerOf(row))}
            >
              <span className={styles.symbol}>
                <PickMark select={compare} ticker={tickerOf(row)} />
                {formatSymbol(row.symbol)}
              </span>
              {columns.map((column) =>
                column === 'price' ? (
                  <span key={column} className={styles.price}>
                    {row.price ? formatCurrency(row.price, row.currency) : '—'}{' '}
                    <small>{row.price ? row.currency : ''}</small>
                  </span>
                ) : (
                  <span
                    key={column}
                    className={`${styles.change} ${
                      row.dayPct === null ? '' : row.dayPct < 0 ? styles.down : styles.up
                    }`}
                    title={row.day}
                  >
                    {row.dayPct === null ? '—' : formatPercent(row.dayPct, { signed: true })}
                  </span>
                )
              )}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
