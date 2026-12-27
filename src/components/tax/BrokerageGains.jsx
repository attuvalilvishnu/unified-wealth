'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Link2 } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { realizedGains, usdTradeRange } from '@/lib/tax/acb';
import { formatCurrency } from '@/utils/format';
import styles from './BrokerageGains.module.css';

const FLAG_TEXT = {
  short: 'Sold more shares than the history shows being bought (older trades, or moved in?). The gain on those is left out.',
  'unknown-cost': 'Some of these shares were moved in from another broker, and their cost isn’t in the data. Check the ACB.',
  'fx-estimate': 'No Bank of Canada rate came back for the trade day, so today’s rate was used.',
  superficial: 'Bought back within 30 days, so the loss is denied for now and added to the cost of the new shares.',
  'superficial-registered':
    'Bought back in a registered account within 30 days. The loss is denied and can’t be claimed later.',
};

const money = (n) => formatCurrency(n, 'CAD');

/**
 * Realized capital gains and losses worked out from the linked brokerages' trades, with
 * the button that puts them in the Investments fields.
 */
export function BrokerageGains({ transactions, accounts, year, fallbackRate, gainsInUse, lossesInUse, onUse }) {
  const range = useMemo(() => usdTradeRange({ transactions, accounts, year }), [transactions, accounts, year]);
  const rangeKey = range ? `${range.start}:${range.end}` : '';
  const [rates, setRates] = useState({ key: '', rates: {} });

  useEffect(() => {
    if (!range) return undefined;
    let live = true;
    fetch(`/api/fx/usdcad?start=${range.start}&end=${range.end}`)
      .then((res) => (res.ok ? res.json() : { rates: {} }))
      .catch(() => ({ rates: {} }))
      .then((json) => live && setRates({ key: rangeKey, rates: json?.rates || {} }));
    return () => {
      live = false;
    };
    // The range is rebuilt on every render; its key says when it really changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeKey]);

  const loadingRates = Boolean(range) && rates.key !== rangeKey;
  const result = useMemo(
    () => realizedGains({ transactions, accounts, year, usdCad: rates.rates, fallbackRate }),
    [transactions, accounts, year, rates.rates, fallbackRate]
  );

  if (result.sales.length === 0) return null;

  const inUse = Number(gainsInUse || 0) === result.capitalGains && Number(lossesInUse || 0) === result.capitalLosses;
  const flagged = result.sales.filter((s) => s.flags.length > 0);

  return (
    <div className={styles.card} role="group" aria-label="Sales from your brokerage">
      <div className={styles.head}>
        <h4 className={styles.title}>
          <Link2 size={13} aria-hidden="true" />
          From your brokerage, {year}
        </h4>
        <span className={styles.count}>
          {result.sales.length} sale{result.sales.length === 1 ? '' : 's'}, non-registered
        </span>
      </div>

      <dl className={styles.totals}>
        <div>
          <dt>Gains</dt>
          <dd className={styles.gain}>{money(result.capitalGains)}</dd>
        </div>
        <div>
          <dt>Losses</dt>
          <dd className={styles.loss}>{money(result.capitalLosses)}</dd>
        </div>
        <div>
          <dt>Net</dt>
          <dd>{money(result.net)}</dd>
        </div>
      </dl>

      {result.deniedLosses > 0 && (
        <p className={styles.note}>
          {money(result.deniedLosses)} of losses are superficial (bought back within 30 days) and not claimed this year.
        </p>
      )}
      {flagged.length > 0 && (
        <p className={styles.review} role="note">
          <AlertTriangle size={14} aria-hidden="true" />
          {flagged.length === 1 ? 'One sale needs' : `${flagged.length} sales need`} a look before you use these: see the
          notes below.
        </p>
      )}

      <div className={styles.actions}>
        {inUse ? (
          <span className={styles.inUse}>
            <Check size={14} aria-hidden="true" /> In use above
          </span>
        ) : (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={loadingRates}
            onClick={() => onUse(result.capitalGains, result.capitalLosses, result.sales)}
          >
            {loadingRates ? 'Getting exchange rates…' : 'Use these amounts'}
          </Button>
        )}
      </div>

      <details className={styles.details}>
        <summary>Each sale</summary>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Security</th>
                <th scope="col" className={styles.num}>
                  Shares
                </th>
                <th scope="col" className={styles.num}>
                  Proceeds
                </th>
                <th scope="col" className={styles.num}>
                  ACB
                </th>
                <th scope="col" className={styles.num}>
                  Gain or loss
                </th>
              </tr>
            </thead>
            <tbody>
              {result.sales.map((sale) => (
                <SaleRow key={sale.id} sale={sale} />
              ))}
            </tbody>
          </table>
        </div>
        <p className={styles.fine}>
          Average cost across all your non-registered accounts, in Canadian dollars at the Bank of Canada rate of each
          trade day. Return of capital (T3 box 42) and trades at brokers that aren&apos;t linked aren&apos;t in here.
          Check against your T5008 slips.
        </p>
      </details>
    </div>
  );
}

function SaleRow({ sale }) {
  return (
    <>
      <tr>
        <td>{sale.date}</td>
        <td>
          <span className={styles.ticker}>{sale.ticker}</span>
          {sale.account && <span className={styles.account}>{sale.account}</span>}
        </td>
        <td className={styles.num}>{Number(sale.quantity.toFixed(4))}</td>
        <td className={styles.num}>{money(sale.proceeds)}</td>
        <td className={styles.num}>{money(sale.acb)}</td>
        <td className={`${styles.num} ${sale.gain < 0 ? styles.loss : sale.gain > 0 ? styles.gain : ''}`}>
          {money(sale.gain)}
        </td>
      </tr>
      {sale.flags.length > 0 && (
        <tr className={styles.flagRow}>
          <td colSpan={6}>
            {sale.flags.map((flag) => (
              <span key={flag} className={styles.flag}>
                {flag === 'superficial' && sale.deniedLoss > 0 ? `${money(sale.deniedLoss)} denied. ` : ''}
                {FLAG_TEXT[flag]}
              </span>
            ))}
          </td>
        </tr>
      )}
    </>
  );
}
