'use client';

import { useEffect, useState } from 'react';
import { PositionLink } from '@/components/common/PositionLink';
import { Loader2 } from 'lucide-react';
import { Modal } from '@/components/common/Modal';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { PillSwitch } from '@/components/common/PillSwitch';
import { periodMoves, symbolsToLoad } from '@/lib/portfolio/periodMoves';
import { computeNetExternalFlows, excludeOwnTransfers } from '@/lib/portfolio/calculator';
import { formatShortDate, formatSignedCurrency } from '@/utils/format';
import styles from './PeriodMovesModal.module.css';

/** Daily closes for each symbol, loaded once per symbol. */
export function useHistories(symbols) {
  const [loaded, setLoaded] = useState({ histories: {}, intraday: {} });
  const key = symbols.join(',');
  useEffect(() => {
    let active = true;
    const missing = key ? key.split(',') : [];
    Promise.all(
      missing.map((symbol) =>
        fetch(`/api/instruments/${encodeURIComponent(symbol)}`)
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => [symbol, data])
          .catch(() => [symbol, null])
      )
    ).then((rows) => {
      if (!active) return;
      setLoaded({
        histories: Object.fromEntries(rows.map(([symbol, data]) => [symbol, Array.isArray(data?.history) ? data.history : []])),
        // 5-minute prices of the last market day, for the 1D chart
        intraday: Object.fromEntries(
          rows.map(([symbol, data]) => [
            symbol,
            {
              points: Array.isArray(data?.intradayHistory) ? data.intradayHistory : [],
              previousClose: Number(data?.quote?.previousClose) || null,
            },
          ])
        ),
      });
    });
    return () => {
      active = false;
    };
  }, [key]);
  const ready = symbols.every((symbol) => symbol in loaded.histories);
  return { histories: loaded.histories, intraday: loaded.intraday, ready };
}

/**
 * What moved the portfolio over the chart's period: each holding's gain or loss and the dividends,
 * opened from "Market and dividends".
 */
// Stocks and ETFs together; crypto and the rest apart
const KIND_ORDER = ['Stocks & ETFs', 'Crypto', 'Bonds', 'Real Estate', 'Other'];
const kindOf = (row) => (row.assetClass === 'Stocks' || row.assetClass === 'ETFs' ? 'Stocks & ETFs' : row.assetClass || 'Other');

const FLOW_TYPES = new Set([
  'CONTRIBUTION',
  'DEPOSIT',
  'INTERNAL_CASH_TRANSFER_IN',
  'TRANSFER_IN',
  'CASH_TRANSFER_IN',
  'RESP_GRANT',
  'GRANT',
  'CESG',
  'WITHDRAWAL',
  'INTERNAL_CASH_TRANSFER_OUT',
  'TRANSFER_OUT',
  'CASH_TRANSFER_OUT',
  'TRANSFER',
  'INTERNAL_TRANSFER',
]);

/**
 * The money in and out over the period, as the chart counts it: each deposit, withdrawal and
 * transfer, whether it counts as new money, and the moves between the user's own accounts left out.
 */
function periodFlows({ transactions, start, end, currency, usdToCad }) {
  const inPeriod = transactions.filter((tx) => {
    const day = String(tx.transactionDate || '').slice(0, 10);
    return day > start && day <= end && FLOW_TYPES.has(String(tx.transactionType || '').toUpperCase());
  });
  const counted = new Set(excludeOwnTransfers(transactions));
  return inPeriod
    .map((tx) => ({
      tx,
      amount: computeNetExternalFlows([tx], currency, usdToCad).netFlows,
      counted: counted.has(tx),
    }))
    .sort((a, b) => String(b.tx.transactionDate).localeCompare(String(a.tx.transactionDate)));
}

export function PeriodMovesModal({
  start,
  end,
  rangeLabel,
  marketGain,
  holdings,
  transactions,
  currency,
  usdToCad,
  onClose,
  onMarkTransfer = null,
  markError = '',
  // Worked out already by the chart, which loads the prices; else loaded here
  moves: givenMoves = null,
}) {
  const symbols = givenMoves ? [] : symbolsToLoad(holdings).map((item) => item.symbol);
  const { histories, ready } = useHistories(symbols);
  const signed = (value) => formatSignedCurrency(value, currency);
  const moves =
    givenMoves || (ready ? periodMoves({ holdings, transactions, histories, start, end, currency, usdToCad }) : null);
  const anyEstimated = moves?.rows.some((row) => row.estimated);
  // One kind of holding only (stocks, ETFs, crypto…), offered when there is more than one kind
  const [kind, setKind] = useState('all');
  const kinds = KIND_ORDER.filter((k) => moves?.rows.some((row) => kindOf(row) === k));
  const shownKind = kinds.length > 1 && kinds.includes(kind) ? kind : 'all';
  const kindRows = (moves?.rows || []).filter((row) => shownKind === 'all' || kindOf(row) === shownKind);
  // Dividends aren't split by holding: shown with all kinds only
  const dividends = shownKind === 'all' ? moves?.dividends || 0 : 0;
  // Gains or losses only, offered when the period has both.
  const [show, setShow] = useState('all');
  const hasGains = kindRows.some((row) => row.gain > 0) || dividends > 0;
  const hasLosses = kindRows.some((row) => row.gain < 0);
  const canFilter = hasGains && hasLosses;
  const shown = canFilter ? show : 'all';
  const rows = kindRows.filter((row) =>
    shown === 'gains' ? row.gain > 0 : shown === 'losses' ? row.gain < 0 : true
  );
  const showDividends = dividends > 0 && shown !== 'losses';
  const together = rows.reduce((sum, row) => sum + row.gain, 0) + (showDividends ? dividends : 0);
  const kindPrefix = shownKind === 'all' ? '' : `${shownKind} `;
  const labelText =
    shown === 'gains'
      ? `${kindPrefix}gains together`
      : shown === 'losses'
        ? `${kindPrefix}losses together`
        : `${kindPrefix}together`;
  const togetherLabel = labelText.charAt(0).toUpperCase() + labelText.slice(1);
  const flows = periodFlows({ transactions, start, end, currency, usdToCad });
  const netCounted = flows.filter((f) => f.counted).reduce((sum, f) => sum + f.amount, 0);
  const shortDay = (date) => formatShortDate(String(date).slice(0, 10));

  return (
    <Modal open onClose={onClose} title={`What moved it · ${rangeLabel}`}>
      <p className={styles.intro}>
        {start === end ? `${formatShortDate(start)}, since the day before's close` : `${formatShortDate(start)} to ${formatShortDate(end)}`}.{' '}
        {start === end ? 'Change on the chart' : 'Market and dividends on the chart'}:{' '}
        <strong className={marketGain >= 0 ? styles.up : styles.down}>{signed(marketGain)}</strong>
      </p>
      {!moves ? (
        <p className={styles.loading} role="status">
          <Loader2 size={16} className={styles.spin} aria-hidden="true" /> Looking up prices…
        </p>
      ) : (
        <>
          {(kinds.length > 1 || canFilter) && (
            <div className={styles.filters}>
              {canFilter && (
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
              )}
              {kinds.length > 1 && (
                <FilterPillDropdown
                  prefix="Type:"
                  ariaLabel="Kind of holding"
                  value={shownKind}
                  isActive={shownKind !== 'all'}
                  options={[{ value: 'all', label: 'All' }, ...kinds.map((k) => ({ value: k, label: k }))]}
                  onChange={setKind}
                  compact
                />
              )}
            </div>
          )}
          <ul className={`${styles.list} tabular-nums`} aria-label="By holding">
            {rows.map((row) => (
              <li key={row.key} className={styles.linkRow}>
                <PositionLink
                  ticker={row.ticker || row.key}
                  className={styles.row}
                  aria-label={`${row.key}${row.name ? `, ${row.name}` : ''}: ${signed(row.gain)}. Open it`}
                >
                <span className={styles.holding}>
                  <InstrumentLogo symbol={row.symbol || row.key} securityName={row.name} size={32} />
                  <span className={styles.name}>
                    <strong>
                      {row.key}
                      {row.estimated && <span className={styles.mark}>*</span>}
                    </strong>
                    {row.name && <small>{row.name}</small>}
                  </span>
                </span>
                <span className={row.gain >= 0 ? styles.up : styles.down}>{signed(row.gain)}</span>
                </PositionLink>
              </li>
            ))}
            {showDividends && (
              <li className={styles.row}>
                <span className={styles.name}>
                  <strong>Dividends</strong>
                  <small>Paid in this period</small>
                </span>
                <span className={styles.up}>{signed(dividends)}</span>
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
            {start === end
              ? 'Worked out from 5-minute prices of what you hold now.'
              : 'Worked out from daily closing prices of what you hold today. Cash interest, fees and holdings sold before today are not in it.'}
          </p>
        </>
      )}
      {flows.length > 0 && (
        <>
          <h4 className={styles.flowTitle}>Money in and out</h4>
          {markError && (
            <p className={styles.warn} role="alert">
              {markError}
            </p>
          )}
          <ul className={`${styles.list} tabular-nums`} aria-label="Money in and out">
            {flows.map(({ tx, amount, counted }) => (
              <li key={tx.id} className={styles.row}>
                <span className={styles.name}>
                  <strong>
                    {shortDay(tx.transactionDate)} · {tx.brokerageName} {tx.accountName}
                  </strong>
                  <small>
                    {tx.description || String(tx.transactionType || '').toLowerCase().replace(/_/g, ' ')}
                    {amount === 0 ? ' · sent without an amount' : ''}
                    {!counted && amount !== 0 ? ' · move between your accounts, not counted' : ''}
                  </small>
                  {onMarkTransfer && amount !== 0 && (tx.isTransferExcluded || (counted && amount > 0)) && (
                    <button
                      type="button"
                      className={styles.flowAction}
                      onClick={() => onMarkTransfer(tx, !tx.isTransferExcluded)}
                    >
                      {tx.isTransferExcluded ? 'Count it as new money' : 'Move between my accounts'}
                    </button>
                  )}
                </span>
                <span className={counted ? (amount >= 0 ? styles.up : styles.down) : styles.muted}>
                  {amount === 0 ? '—' : signed(amount)}
                </span>
              </li>
            ))}
            <li className={`${styles.row} ${styles.total}`}>
              <span className={styles.name}>
                <strong>Net deposits counted</strong>
              </span>
              <span>{signed(netCounted)}</span>
            </li>
          </ul>
          <p className={styles.note}>
            The chart&apos;s net deposits. They don&apos;t change Market and dividends, which comes from your holdings. A
            deposit that came from another of your accounts isn&apos;t new money: mark it, and it is left out.
          </p>
        </>
      )}
    </Modal>
  );
}
