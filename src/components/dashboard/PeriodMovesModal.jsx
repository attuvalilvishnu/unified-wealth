'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from '@/components/common/Modal';
import { PillSwitch } from '@/components/common/PillSwitch';
import { periodMoves, symbolsToLoad } from '@/lib/portfolio/periodMoves';
import { formatShortDate, formatSignedCurrency } from '@/utils/format';
import styles from './PeriodMovesModal.module.css';

/** Daily closes for each symbol, loaded once per symbol. */
function useHistories(symbols) {
  const [histories, setHistories] = useState({});
  const key = symbols.join(',');
  useEffect(() => {
    let active = true;
    const missing = key ? key.split(',') : [];
    Promise.all(
      missing.map((symbol) =>
        fetch(`/api/instruments/${encodeURIComponent(symbol)}`)
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => [symbol, Array.isArray(data?.history) ? data.history : []])
          .catch(() => [symbol, []])
      )
    ).then((loaded) => {
      if (active) setHistories(Object.fromEntries(loaded));
    });
    return () => {
      active = false;
    };
  }, [key]);
  const ready = symbols.every((symbol) => symbol in histories);
  return { histories, ready };
}

/**
 * What moved the portfolio over the chart's period: each holding's gain or loss and the dividends,
 * opened from "Market and dividends".
 */
export function PeriodMovesModal({ start, end, rangeLabel, marketGain, holdings, transactions, currency, usdToCad, onClose }) {
  const symbols = symbolsToLoad(holdings).map((item) => item.symbol);
  const { histories, ready } = useHistories(symbols);
  const signed = (value) => formatSignedCurrency(value, currency);
  const moves = ready
    ? periodMoves({ holdings, transactions, histories, start, end, currency, usdToCad })
    : null;
  const anyEstimated = moves?.rows.some((row) => row.estimated);
  // Gains or losses only, offered when the period has both.
  const [show, setShow] = useState('all');
  const hasGains = Boolean(moves && (moves.rows.some((row) => row.gain > 0) || moves.dividends > 0));
  const hasLosses = Boolean(moves?.rows.some((row) => row.gain < 0));
  const canFilter = hasGains && hasLosses;
  const shown = canFilter ? show : 'all';
  const rows = (moves?.rows || []).filter((row) =>
    shown === 'gains' ? row.gain > 0 : shown === 'losses' ? row.gain < 0 : true
  );
  const showDividends = Boolean(moves?.dividends > 0) && shown !== 'losses';
  const together = rows.reduce((sum, row) => sum + row.gain, 0) + (showDividends ? moves.dividends : 0);
  const togetherLabel = shown === 'gains' ? 'Gains together' : shown === 'losses' ? 'Losses together' : 'Together';

  return (
    <Modal open onClose={onClose} title={`What moved it · ${rangeLabel}`}>
      <p className={styles.intro}>
        {formatShortDate(start)} to {formatShortDate(end)}. Market and dividends on the chart:{' '}
        <strong className={marketGain >= 0 ? styles.up : styles.down}>{signed(marketGain)}</strong>
      </p>
      {!moves ? (
        <p className={styles.loading} role="status">
          <Loader2 size={16} className={styles.spin} aria-hidden="true" /> Looking up prices…
        </p>
      ) : (
        <>
          {canFilter && (
            <div className={styles.filter}>
              <PillSwitch
                label="Show"
                value={shown}
                onChange={setShow}
                options={[
                  ['all', 'All'],
                  ['gains', 'Gains'],
                  ['losses', 'Losses'],
                ]}
              />
            </div>
          )}
          <ul className={`${styles.list} tabular-nums`} aria-label="By holding">
            {rows.map((row) => (
              <li key={row.key} className={styles.row}>
                <span className={styles.name}>
                  <strong>
                    {row.key}
                    {row.estimated && <span className={styles.mark}>*</span>}
                  </strong>
                  {row.name && <small>{row.name}</small>}
                </span>
                <span className={row.gain >= 0 ? styles.up : styles.down}>{signed(row.gain)}</span>
              </li>
            ))}
            {showDividends && (
              <li className={styles.row}>
                <span className={styles.name}>
                  <strong>Dividends</strong>
                  <small>Paid in this period</small>
                </span>
                <span className={styles.up}>{signed(moves.dividends)}</span>
              </li>
            )}
            <li className={`${styles.row} ${styles.total}`}>
              <span className={styles.name}>
                <strong>{togetherLabel}</strong>
              </span>
              <span className={together >= 0 ? styles.up : styles.down}>{signed(together)}</span>
            </li>
          </ul>
          {moves.rows.length === 0 && moves.dividends === 0 && (
            <p className={styles.note}>No holdings with prices for this period.</p>
          )}
          {anyEstimated && (
            <p className={styles.note}>* Bought or sold in this period, so worked out from the trades: close, not exact.</p>
          )}
          {moves.unknown.length > 0 && (
            <p className={styles.note}>No price history for {moves.unknown.join(', ')}, so left out.</p>
          )}
          <p className={styles.note}>
            Worked out from daily closing prices. A gap to the chart’s figure comes from cash interest, fees, currency
            moves, or holdings sold before today.
          </p>
        </>
      )}
    </Modal>
  );
}
