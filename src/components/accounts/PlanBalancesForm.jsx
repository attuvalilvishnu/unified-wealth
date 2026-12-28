'use client';

import { useState } from 'react';
import { Button } from '@/components/common/Button';
import { useRefreshPages } from '@/lib/hooks/useRefreshPages';
import styles from './PlanBalancesForm.module.css';

// A group plan's accounts (an employer's, such as Manulife's), each kept as one holding of its
// balance: it shows on every page and counts in the portfolio
export const PLAN_ACCOUNTS = [
  {
    key: 'rrsp',
    label: 'My RRSP',
    accountName: 'Group RRSP',
    accountType: 'RRSP',
    ticker: 'GROUP-RRSP',
  },
  {
    key: 'spousal',
    label: 'Spousal RRSP',
    accountName: 'Spousal RRSP',
    accountType: 'RRSP',
    ticker: 'GROUP-SRRSP',
  },
  {
    key: 'rpp',
    label: 'Pension (RPP)',
    accountName: 'Pension (RPP)',
    accountType: 'RPP',
    ticker: 'GROUP-RPP',
  },
];

/** What is sent to save one account's balance as a holding. */
export function planBalanceHolding(brokerage, account, balance) {
  return {
    brokerage,
    accountName: account.accountName,
    accountType: account.accountType,
    ticker: account.ticker,
    securityName: `${brokerage} ${account.accountName} balance`,
    assetType: 'Other',
    quantity: 1,
    currentPrice: balance,
    currency: 'CAD',
  };
}

/**
 * The balances of a broker's group plan accounts, typed in from its app or statement: each one
 * filled in becomes an account of that broker.
 */
export function PlanBalancesForm({ brokerage }) {
  const refreshPages = useRefreshPages();
  const [values, setValues] = useState({});
  const [state, setState] = useState({ busy: false, error: '' });

  const filled = PLAN_ACCOUNTS.filter((account) => Number(values[account.key]) > 0);
  const save = async (e) => {
    e.preventDefault();
    if (filled.length === 0 || state.busy) return;
    setState({ busy: true, error: '' });
    try {
      for (const account of filled) {
        const res = await fetch('/api/holdings/manual', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(planBalanceHolding(brokerage, account, Number(values[account.key]))),
        });
        if (!res.ok) {
          const json = await res.json().catch(() => ({}));
          throw new Error(json?.error || `Could not save ${account.label}.`);
        }
      }
      setValues({});
      setState({ busy: false, error: '' });
      refreshPages();
    } catch (err) {
      setState({ busy: false, error: err?.message || 'Could not save the balances.' });
    }
  };

  return (
    <form className={styles.form} onSubmit={save}>
      <div className={styles.title}>Add your {brokerage} accounts</div>
      <p className={styles.note}>
        Type in each account&apos;s balance from {brokerage}&apos;s app or statement; leave out any
        you don&apos;t have. Each becomes a {brokerage} account here and counts in your portfolio.
        Its contributions keep coming from your receipts.
      </p>
      <div className={styles.fields}>
        {PLAN_ACCOUNTS.map((account) => (
          <label key={account.key} className={styles.field}>
            <span>{account.label}</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              placeholder="Balance ($)"
              aria-label={`${account.label} balance`}
              value={values[account.key] ?? ''}
              onChange={(e) => setValues((prev) => ({ ...prev, [account.key]: e.target.value }))}
            />
          </label>
        ))}
      </div>
      {state.error && (
        <div className={styles.error} role="alert">
          {state.error}
        </div>
      )}
      <Button
        type="submit"
        variant="primary"
        size="sm"
        disabled={state.busy || filled.length === 0}
      >
        {state.busy
          ? 'Saving...'
          : filled.length > 1
            ? `Add ${filled.length} accounts`
            : 'Add account'}
      </Button>
    </form>
  );
}
