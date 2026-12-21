'use client';

import { useSyncExternalStore } from 'react';
import { marketStatus } from '@/lib/market/marketHours';
import styles from './MarketStatus.module.css';

const everyHalfMinute = (onChange) => {
  const timer = setInterval(onChange, 30000);
  return () => clearInterval(timer);
};
const thisMinute = () => Math.floor(Date.now() / 60000);
const unknownOnServer = () => null;

/** "Market open · closes at 4 p.m. ET", kept up to date while the page is open. */
export function MarketStatus() {
  const minute = useSyncExternalStore(everyHalfMinute, thisMinute, unknownOnServer);
  if (minute === null) return <span className={styles.status}>&nbsp;</span>;
  const { isOpen, label, detail } = marketStatus(minute * 60000);
  return (
    <span className={styles.status}>
      <span className={`${styles.dot} ${isOpen ? styles.dotOpen : ''}`} aria-hidden="true" />
      <span>
        <strong>{label}</strong>
        {detail && ` · ${detail}`}
      </span>
    </span>
  );
}
