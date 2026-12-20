'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { convertCurrency } from '@/lib/portfolio/calculator';
import {
  accountInterestRate,
  expectedInterest,
  summarizeInterest,
} from '@/lib/portfolio/interest';
import { usesPlanRate } from '@/lib/portfolio/wealthsimplePlan';
import { formatCurrency, formatShortDate, HIDDEN_AMOUNT } from '@/utils/format';
import styles from './InterestCard.module.css';

/** Interest paid so far and, when the rate is known, what the balance should earn. */
export function InterestCard({ account, transactions, fxRate }) {
  const { displayCurrency, hideBalances, wealthsimplePlan, wealthsimpleRates } = usePreferences();
  const usdToCadRate = fxRate?.rate || null;
  const { rate, plan, paidOn, previous } = useMemo(
    () =>
      accountInterestRate({
        account,
        transactions,
        plan: wealthsimplePlan,
        plans: wealthsimpleRates.plans,
      }),
    [account, transactions, wealthsimplePlan, wealthsimpleRates]
  );
  const earned = useMemo(
    () => summarizeInterest({ transactions, displayCurrency, usdToCadRate }),
    [transactions, displayCurrency, usdToCadRate]
  );
  const expected = expectedInterest(
    convertCurrency(
      Number(account.cashBalance || 0),
      account.currency || 'CAD',
      displayCurrency,
      usdToCadRate
    ),
    rate
  );
  const money = (value) => {
    if (value === null || value === undefined) return 'Unavailable';
    return hideBalances ? HIDDEN_AMOUNT : formatCurrency(value, displayCurrency);
  };

  const stats = [
    {
      label: 'Earned so far',
      value: money(earned.total),
      detail:
        earned.count === 0 && earned.total !== null
          ? 'No interest paid yet'
          : `${money(earned.thisYear)} this year`,
    },
  ];
  if (rate !== null) {
    stats.push(
      {
        label: 'Expected a year',
        value: money(expected?.yearly),
        detail: `About ${money(expected?.monthly)} a month`,
      },
      {
        label: 'Interest rate',
        value: `${rate}%`,
        detail: paidOn
          ? `From your ${formatShortDate(paidOn)} payment`
          : `Your Wealthsimple ${plan} plan`,
      }
    );
  }

  return (
    <section className={styles.card} aria-labelledby="interest-title">
      <h2 id="interest-title" className={styles.title}>
        Interest
      </h2>
      <div className={styles.stats}>
        {stats.map((stat) => (
          <div key={stat.label} className={`${styles.stat} tabular-nums`}>
            <span className={styles.label}>{stat.label}</span>
            <span className={styles.value}>{stat.value}</span>
            <span className={styles.detail}>{stat.detail}</span>
          </div>
        ))}
      </div>
      {previous !== null && (
        <p className={rate < previous ? styles.drop : styles.rise} role="status">
          {plan
            ? `Your last payment worked out to ${rate}%, not the ${previous}% of the ${plan} plan.`
            : `Your rate went ${rate < previous ? 'down' : 'up'} from ${previous}% to ${rate}%.`}
          {usesPlanRate(account) && (
            <>
              {' '}
              If your plan changed, update it in{' '}
              <Link href="/settings#wealthsimple-plan">Settings</Link>.
            </>
          )}
        </p>
      )}
      {rate !== null && (
        <p className={styles.note}>
          Expected interest uses today&apos;s balance. The rate updates once interest is paid for a
          full month.
        </p>
      )}
    </section>
  );
}
