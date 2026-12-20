'use client';

import Link from 'next/link';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { getRoomStatus } from '@/lib/portfolio/contributionLimits';
import { normalizeRegisteredType } from '@/lib/portfolio/contributions';
import { formatCurrency, HIDDEN_AMOUNT } from '@/utils/format';
import styles from './RoomLeft.module.css';

const TYPES = ['RRSP', 'TFSA', 'FHSA'];

const ADVICE = { over: 'Over limit', full: 'Full', low: 'Almost full' };

/** One short line under each amount, so the cards stay the same height. */
function footnote(item, status) {
  if (status === 'unknown') return item.year;
  if (!ADVICE[status]) return item.isEstimate ? `Estimate · ${item.year}` : item.year;
  return item.isEstimate ? `${ADVICE[status]} (est.)` : `${ADVICE[status]} · ${item.year}`;
}

/** How much can still be contributed this year, for each registered account type the user has. */
export function RoomLeft({ room = [], accounts = [], onAddDocument }) {
  const { displayCurrency, hideBalances } = usePreferences();
  const owned = new Set(accounts.map((a) => normalizeRegisteredType(a.accountType)));
  const items = TYPES.filter((type) => owned.has(type))
    .map((type) => room.find((r) => r.accountType === type))
    .filter(Boolean);
  if (items.length === 0) return null;

  const money = (value) => (hideBalances ? HIDDEN_AMOUNT : formatCurrency(value, displayCurrency));

  return (
    <section className={styles.strip} aria-label="Contribution room left">
      {items.map((item) => {
        const status = getRoomStatus(item);
        return (
          <Link
            key={item.accountType}
            href={status === 'unknown' ? '/accounts?action=cra' : `/accounts/${item.accountType}`}
            onClick={
              status === 'unknown' && onAddDocument
                ? (event) => {
                    event.preventDefault();
                    onAddDocument();
                  }
                : undefined
            }
            className={styles.item}
            data-status={status}
            title={item.note}
          >
            <span className={styles.label}>{item.accountType} room left</span>
            {status === 'unknown' ? (
              <strong className={styles.add}>Add CRA file</strong>
            ) : (
              <strong className={`${styles.amount} tabular-nums`}>
                {money(status === 'over' ? item.overContributed : item.remaining)}
              </strong>
            )}
            <span className={styles.foot}>{footnote(item, status)}</span>
          </Link>
        );
      })}
    </section>
  );
}
