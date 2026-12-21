'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { CalendarOff, Coins, Repeat } from 'lucide-react';
import { Card } from '@/components/common/Card';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { dayAfter } from '@/lib/market/marketHours';
import { buildComingUp } from '@/lib/portfolio/comingUp';
import { marketDayOf } from '@/lib/portfolio/dayChange';
import { formatCurrency, HIDDEN_AMOUNT } from '@/utils/format';
import styles from './ComingUpCard.module.css';

const ICONS = { market: CalendarOff, dividend: Coins, buy: Repeat };

const dayLabel = new Intl.DateTimeFormat('en-CA', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

/** Dividends, recurring buys and market holidays of the next 7 days. */
export function ComingUpCard({ dividends, transactions, accounts, fxRate }) {
  const { displayCurrency, hideBalances } = usePreferences();
  const days = useMemo(
    () => buildComingUp({ dividends, transactions, accounts, fxRate, displayCurrency }),
    [dividends, transactions, accounts, fxRate, displayCurrency]
  );
  if (days.length === 0) return null;

  const today = marketDayOf(new Date());
  const nameOf = (day) =>
    day === today
      ? 'Today'
      : day === dayAfter(today)
        ? 'Tomorrow'
        : dayLabel.format(new Date(`${day}T00:00:00Z`));
  const money = (amount, currency) => (hideBalances ? HIDDEN_AMOUNT : formatCurrency(amount, currency));

  return (
    <Card title="Coming up" subtitle="Next 7 days, based on your past activity">
      <ol className={styles.days}>
        {days.map(({ day, events }) => (
          <li key={day} className={styles.day}>
            <h3 className={styles.dayName}>{nameOf(day)}</h3>
            <ul className={styles.events}>
              {events.map((event) => {
                const Icon = ICONS[event.kind];
                const content = (
                  <>
                    <Icon size={16} className={styles.icon} aria-hidden="true" />
                    <span className={styles.text}>
                      <span className={styles.title}>{event.title}</span>
                      {event.detail && <span className={styles.detail}>{event.detail}</span>}
                      {event.short?.map(({ account, amount, currency }) => (
                        <span key={account} className={styles.short}>
                          {account} is {money(amount, currency)} short
                        </span>
                      ))}
                    </span>
                    {event.amount > 0 && (
                      <span className={`${styles.amount} tabular-nums`}>
                        {event.kind === 'dividend' && !hideBalances && '+'}
                        {money(event.amount, displayCurrency)}
                      </span>
                    )}
                  </>
                );
                return (
                  <li key={event.kind}>
                    {event.href ? (
                      <Link href={event.href} className={styles.event}>
                        {content}
                      </Link>
                    ) : (
                      <div className={styles.event}>{content}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ol>
    </Card>
  );
}
