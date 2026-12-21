'use client';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { formatCurrency, formatQuantity, formatSignedCurrency, HIDDEN_AMOUNT } from '@/utils/format';
import { formatTime, useInBrowser, ValueChart } from './ValueChart';
import styles from './PaperTradingView.module.css';

function PaperAccount({ account, hidden }) {
  const inBrowser = useInBrowser();
  const { latest, currency } = account;
  const show = (value, cur = currency, format = formatCurrency) => {
    if (value === null || value === undefined) return '—';
    return hidden ? HIDDEN_AMOUNT : format(value, cur);
  };
  const tiles = latest && [
    ['Account value', show(latest.netLiquidation)],
    ['Available funds', show(latest.availableFunds)],
    ['Cash', show(latest.totalCashValue)],
    ['Unrealized P&L', show(latest.unrealizedPnL, currency, formatSignedCurrency)],
  ];

  return (
    <>
      <Card
        title="Latest saved values"
        subtitle={[account.maskedId, account.accountType, currency].filter(Boolean).join(' · ')}
      >
        {latest ? (
          <>
            <dl className={styles.tiles}>
              {tiles.map(([label, value]) => (
                <div key={label} className={styles.tile}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <p className={styles.note}>Not live. Saved {inBrowser ? formatTime(latest.capturedAt) : '…'}</p>
          </>
        ) : (
          <p className={styles.note}>Nothing has been saved for this account yet.</p>
        )}
      </Card>

      <Card title="Account value over time">
        <ValueChart points={account.points} currency={currency} hidden={hidden} />
      </Card>

      {latest && (
        <Card title="Positions" subtitle={`${latest.positions.length} open when last saved`}>
          {latest.positions.length === 0 ? (
            <p className={styles.note}>This paper account held only cash.</p>
          ) : (
            <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Paper positions">
              <table className={styles.table}>
                <thead>
                  <tr>
                    {['Symbol', 'Quantity', 'Average cost', 'Price', 'Value', 'Unrealized P&L'].map((h) => (
                      <th key={h} scope="col">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {latest.positions.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.symbol}</strong>
                        <span className={styles.muted}>{p.currency}</span>
                      </td>
                      <td>{hidden ? '••••' : formatQuantity(p.quantity)}</td>
                      <td>{show(p.averageCost, p.currency)}</td>
                      <td>{p.marketPrice === null ? '—' : formatCurrency(p.marketPrice, p.currency)}</td>
                      <td>{show(p.marketValue, p.currency)}</td>
                      <td>{show(p.unrealizedPnL, p.currency, formatSignedCurrency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </>
  );
}

/** @param {{ accounts: object[] | null }} props `null` means the history could not be loaded */
export function PaperTradingView({ accounts }) {
  const { hideBalances } = usePreferences();
  return (
    <div className={styles.page}>
      <header>
        <div className={styles.titleRow}>
          <h1 className={styles.title}>Paper Trading</h1>
          <Badge tone="amber">Not real money</Badge>
        </div>
        <p className={styles.note}>
          Practice account at Interactive Brokers. View only, visible only to you, and not counted in your net worth.
        </p>
      </header>

      {accounts === null && (
        <Card>
          <EmptyState title="Couldn't load your paper history" description="Please reload the page in a moment." />
        </Card>
      )}
      {accounts?.length === 0 && (
        <Card>
          <EmptyState
            title="No paper history yet"
            description="Open the trading dashboard on your Mac with history saving turned on. It saves about once an hour."
          />
        </Card>
      )}
      {accounts?.map((account) => <PaperAccount key={account.id} account={account} hidden={hideBalances} />)}
    </div>
  );
}
