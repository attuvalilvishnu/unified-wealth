'use client';

import { useMemo } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Coins,
  Minus,
  Plus,
} from 'lucide-react';
import { formatCurrency, formatQuantity, formatSignedCurrency, formatSymbol } from '@/utils/format';
import styles from './ActivityFeed.module.css';

function formatDateGroupLabel(dateValue) {
  if (!dateValue) return 'OTHER';
  const raw = String(dateValue).slice(0, 10);
  const parsed = new Date(`${raw}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return raw.toUpperCase();

  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayStr = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(yesterday.getDate()).padStart(2, '0')}`;

  if (raw === todayStr) return 'TODAY';
  if (raw === yesterdayStr) return 'YESTERDAY';

  return parsed
    .toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    })
    .toUpperCase();
}

function getActivityMeta(tx) {
  const t = String(tx.transactionType || '').toUpperCase();
  const sym = tx.ticker ? formatSymbol(tx.ticker) : '';

  if (t.includes('DIV')) {
    return {
      title: sym ? `Dividend · ${sym}` : tx.description || 'Dividend',
      icon: <Coins size={17} />,
      toneClass: styles.iconDiv,
    };
  }
  if (t.includes('BUY') || t.includes('PURCHASE') || t.includes('DRIP')) {
    return {
      title: sym ? `Buy ${sym}` : tx.description || 'Buy',
      icon: <ArrowDownLeft size={17} />,
      toneClass: styles.iconBuy,
    };
  }
  if (t.includes('SELL')) {
    return {
      title: sym ? `Sell ${sym}` : tx.description || 'Sell',
      icon: <ArrowUpRight size={17} />,
      toneClass: styles.iconSell,
    };
  }
  if (t.includes('TRANSFER') || t.includes('FX')) {
    return {
      title: tx.description || (t.includes('FX') ? 'Currency conversion' : 'Transfer'),
      icon: <ArrowLeftRight size={17} />,
      toneClass: '',
    };
  }
  if (t.includes('CONTRIBUTION') || t.includes('DEPOSIT')) {
    return {
      title: tx.description || 'Deposit',
      icon: <Plus size={17} />,
      toneClass: styles.iconDiv,
    };
  }
  if (t.includes('WITHDRAWAL') || t.includes('FEE')) {
    return {
      title: tx.description || tx.transactionType || 'Withdrawal',
      icon: <Minus size={17} />,
      toneClass: '',
    };
  }
  return {
    title: sym ? `${tx.transactionType} ${sym}` : tx.description || tx.transactionType || 'Activity',
    icon: <ArrowLeftRight size={17} />,
    toneClass: '',
  };
}

/**
 * Date-grouped activity list (Wealthsimple-style) with uppercase date headers,
 * left type icon tiles, and right-aligned amounts + unit metadata.
 */
export function ActivityFeed({
  transactions = [],
  hideBalances = false,
  showAccount = true,
}) {
  const groups = useMemo(() => {
    const map = new Map();
    for (const tx of transactions) {
      const dateKey = String(tx.transactionDate || '').slice(0, 10) || 'OTHER';
      if (!map.has(dateKey)) {
        map.set(dateKey, {
          key: dateKey,
          label: formatDateGroupLabel(dateKey),
          items: [],
        });
      }
      map.get(dateKey).items.push(tx);
    }
    return Array.from(map.values());
  }, [transactions]);

  return (
    <div className={styles.feed}>
      {groups.map((group) => (
        <section key={group.key} className={styles.dateGroup} aria-label={group.label}>
          <div className={styles.dateHeader}>{group.label}</div>
          <div className={styles.rows}>
            {group.items.map((tx) => {
              const meta = getActivityMeta(tx);
              const isPos = Number(tx.totalAmount) > 0;
              const subParts = [];
              if (showAccount && tx.accountName) subParts.push(tx.accountName);
              if (showAccount && tx.brokerageName) subParts.push(tx.brokerageName);
              if (!showAccount && tx.transactionType) subParts.push(tx.transactionType);

              const rightSub =
                tx.quantity && tx.price
                  ? `${formatQuantity(tx.quantity)} @ ${formatCurrency(tx.price, tx.currency)}`
                  : tx.currency || '';

              return (
                <div key={tx.id} className={styles.row}>
                  <div className={styles.left}>
                    <span className={`${styles.iconBox} ${meta.toneClass}`} aria-hidden="true">
                      {meta.icon}
                    </span>
                    <div className={styles.textCol}>
                      <span className={styles.title}>{meta.title}</span>
                      {subParts.length > 0 && (
                        <span className={styles.subtitle}>{subParts.join(' · ')}</span>
                      )}
                    </div>
                  </div>
                  <div className={styles.right}>
                    <span
                      className={`${styles.amount} ${isPos ? styles.amountPos : ''} tabular-nums`}
                    >
                      {hideBalances
                        ? '$••••'
                        : `${formatSignedCurrency(tx.totalAmount, tx.currency)} ${tx.currency}`}
                    </span>
                    {rightSub && (
                      <span className={`${styles.subAmount} tabular-nums`}>{rightSub}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
