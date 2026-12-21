'use client';

import Link from 'next/link';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { formatCurrency, formatPercent, formatSymbol } from '@/utils/format';
import { useWatchlistRows } from './useWatchlistRows';
import styles from './WatchlistCard.module.css';

const SHOWN = 6;

/** The Watchlist on the Dashboard: the first few with their price and change. */
export function WatchlistCard({ holdings }) {
  const rows = useWatchlistRows(holdings);
  return (
    <Card
      title="Watchlist"
      actions={
        <Link href="/watchlist">
          <Button variant="secondary" size="sm" pill>
            {rows.length > SHOWN ? `View all (${rows.length})` : 'View all'}
          </Button>
        </Link>
      }
    >
      <ul className={styles.list} aria-label="Watchlist">
        {rows.slice(0, SHOWN).map((row) => (
          <li key={row.symbol}>
            <Link href={row.href} className={`${styles.row} tabular-nums`}>
              <span className={styles.symbol}>{formatSymbol(row.symbol)}</span>
              <span className={styles.price}>
                {row.price ? formatCurrency(row.price, row.currency) : '—'}{' '}
                <small>{row.price ? row.currency : ''}</small>
              </span>
              <span
                className={`${styles.change} ${
                  row.dayPct === null ? '' : row.dayPct < 0 ? styles.down : styles.up
                }`}
                title={row.day}
              >
                {row.dayPct === null ? '—' : formatPercent(row.dayPct, { signed: true })}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
