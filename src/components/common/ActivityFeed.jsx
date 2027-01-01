'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { positionHref } from '@/components/common/PositionLink';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Coins,
  Minus,
  Plus,
} from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Modal } from '@/components/common/Modal';
import {
  formatCurrency,
  formatQuantity,
  formatShortDate,
  formatSignedCurrency,
  formatSymbol,
  formatTransactionType,
  getAccountDisplayName,
  inView,
} from '@/utils/format';
import styles from './ActivityFeed.module.css';
import { useBrokerageLabel, usePreferences } from '@/components/layout/PreferencesContext';

/**
 * A transaction's amounts as the page shows them: in its own currency, or with the page in USD,
 * a CAD one in US dollars. `code` adds the currency after it.
 */
function useTxMoney(fxRate) {
  const { displayCurrency } = usePreferences();
  return (tx, value, { signed = false, code = true } = {}) => {
    const shown = inView(value, tx.currency, displayCurrency, fxRate?.rate);
    const text = (signed ? formatSignedCurrency : formatCurrency)(shown.amount, shown.currency);
    return code && shown.currency ? `${text} ${shown.currency}` : text;
  };
}

function formatDateGroupLabel(dateValue) {
  if (!dateValue) return 'Other';
  const raw = String(dateValue).slice(0, 10);
  const parsed = new Date(`${raw}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return raw === 'OTHER' ? 'Other' : raw;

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

  if (raw === todayStr) return 'Today';
  if (raw === yesterdayStr) return 'Yesterday';

  return parsed
    .toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
}

function cleanLabel(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  if (/^[A-Z0-9_]+$/.test(raw)) {
    return raw
      .toLowerCase()
      .split('_')
      .map((w, idx) => (idx === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
      .join(' ');
  }
  return raw;
}

function getActivityMeta(tx) {
  const t = String(tx.transactionType || '').toUpperCase();
  const desc = String(tx.description || '').toUpperCase();
  const sym = tx.ticker ? formatSymbol(tx.ticker) : '';
  const isPos = Number(tx.totalAmount) > 0;

  if (t.includes('DIV')) {
    return {
      title: sym ? `Dividend · ${sym}` : cleanLabel(tx.description) || 'Dividend',
      icon: <Coins size={17} />,
      iconTone: 'dividend',
    };
  }
  if (t.includes('BUY') || t.includes('PURCHASE') || t.includes('DRIP')) {
    return {
      title: sym ? `Buy ${sym}` : cleanLabel(tx.description) || 'Buy',
      icon: <ArrowDownLeft size={17} />,
      iconTone: 'buy',
    };
  }
  if (t.includes('SELL')) {
    return {
      title: sym ? `Sell ${sym}` : cleanLabel(tx.description) || 'Sell',
      icon: <ArrowUpRight size={17} />,
      iconTone: 'sell',
    };
  }
  if (t.includes('TRANSFER') || desc.includes('INTERNAL_CASH_TRANSFER') || t.includes('FX')) {
    const label = t.includes('FX')
      ? 'Currency conversion'
      : desc.includes('INTERNAL_CASH_TRANSFER') || t.includes('TRANSFER')
        ? isPos
          ? 'Transfer in'
          : 'Transfer out'
        : cleanLabel(tx.description) || 'Transfer';
    return {
      title: label,
      icon: <ArrowLeftRight size={17} />,
      iconTone: 'neutral',
    };
  }
  if (t.includes('CONTRIBUTION') || t.includes('DEPOSIT')) {
    return {
      title: cleanLabel(tx.description) || 'Deposit',
      icon: <Plus size={17} />,
      iconTone: 'dividend',
    };
  }
  if (t.includes('WITHDRAWAL') || t.includes('FEE')) {
    return {
      title: cleanLabel(tx.description || tx.transactionType) || 'Withdrawal',
      icon: <Minus size={17} />,
      iconTone: 'neutral',
    };
  }
  return {
    title: sym
      ? `${cleanLabel(tx.transactionType)} ${sym}`
      : cleanLabel(tx.description || tx.transactionType) || 'Activity',
    icon: <ArrowLeftRight size={17} />,
    iconTone: 'neutral',
  };
}

export function TransactionDetailModal({
  tx,
  accounts = [],
  onClose,
  hideBalances = false,
  fxRate = null,
}) {
  const txMoney = useTxMoney(fxRate);
  if (!tx) return null;
  const meta = getActivityMeta(tx);
  const isPos = Number(tx.totalAmount) > 0;
  const account = accounts.find((entry) => entry.id === tx.accountId);
  const accountDisplayName = account
    ? getAccountDisplayName(account)
    : tx.accountName
      ? getAccountDisplayName(tx.accountName)
      : '';

  return (
    <Modal open={Boolean(tx)} onClose={onClose} title={meta.title}>
      <div className={styles.detailBody}>
        <div className={styles.detailHero}>
          <div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
              Total amount
            </div>
            <div
              className={`${styles.detailAmount} ${isPos ? styles.amountPos : ''} tabular-nums`}
            >
              {hideBalances
                ? '$••••'
                : txMoney(tx, tx.totalAmount, { signed: true })}
            </div>
          </div>
          <Badge tone={isPos ? 'emerald' : 'neutral'}>
            {formatTransactionType(tx.transactionType) || 'Activity'}
          </Badge>
        </div>

        <div className={styles.detailList}>
          <div className={styles.detailRow}>
            <span className={styles.detailKey}>Date</span>
            <span className={`${styles.detailVal} tabular-nums`}>
              {tx.transactionDate ? formatShortDate(tx.transactionDate) : '—'}
            </span>
          </div>
          <div className={styles.detailRow}>
            <span className={styles.detailKey}>Account</span>
            <span className={styles.detailVal}>
              {[tx.brokerageName, accountDisplayName].filter(Boolean).join(' · ') || '—'}
            </span>
          </div>
          {tx.ticker && (
            <div className={styles.detailRow}>
              <span className={styles.detailKey}>Symbol</span>
              {positionHref(tx.ticker) ? (
                <Link
                  href={positionHref(tx.ticker)}
                  className={styles.detailVal}
                  style={{ color: 'var(--accent-emerald-bright)', textDecoration: 'underline' }}
                  onClick={onClose}
                >
                  {formatSymbol(tx.ticker)}
                </Link>
              ) : (
                <span className={styles.detailVal}>{formatSymbol(tx.ticker)}</span>
              )}
            </div>
          )}
          {Number(tx.quantity || 0) !== 0 && (
            <div className={styles.detailRow}>
              <span className={styles.detailKey}>Quantity</span>
              <span className={`${styles.detailVal} tabular-nums`}>
                {hideBalances ? '••••' : formatQuantity(tx.quantity)}
              </span>
            </div>
          )}
          {Number(tx.price || 0) !== 0 && (
            <div className={styles.detailRow}>
              <span className={styles.detailKey}>Price</span>
              <span className={`${styles.detailVal} tabular-nums`}>
                {txMoney(tx, tx.price)}
              </span>
            </div>
          )}
          {Number(tx.fees || 0) !== 0 && (
            <div className={styles.detailRow}>
              <span className={styles.detailKey}>Fees</span>
              <span className={`${styles.detailVal} tabular-nums`}>
                {txMoney(tx, tx.fees)}
              </span>
            </div>
          )}
          {tx.source && (
            <div className={styles.detailRow}>
              <span className={styles.detailKey}>Source</span>
              <span className={styles.detailVal}>{formatTransactionType(tx.source)}</span>
            </div>
          )}
        </div>

        {tx.description && (
          <div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 6 }}>
              Brokerage description / memo
            </div>
            <div className={styles.detailDescBox}>{tx.description}</div>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function ActivityFeedRows({ children }) {
  return <div className={styles.rows}>{children}</div>;
}

export function ActivityFeedRow({
  title,
  subtitle,
  details,
  amount,
  amountSub,
  icon,
  iconTone = 'neutral',
  isPositive = false,
  onClick,
  className,
  // A button of its own under the amount, for a row that does not open anything.
  action,
}) {
  const Row = onClick ? 'button' : 'div';
  const iconToneClass = {
    buy: styles.iconBuy,
    dividend: styles.iconDiv,
    sell: styles.iconSell,
  }[iconTone];

  return (
    <Row
      type={onClick ? 'button' : undefined}
      className={`${styles.row} ${onClick ? '' : styles.rowStatic} ${className || ''}`}
      onClick={onClick}
    >
      <div className={styles.left}>
        <span className={`${styles.iconBox} ${iconToneClass || ''}`} aria-hidden="true">
          {icon}
        </span>
        <div className={styles.textCol}>
          <span className={styles.title}>{title}</span>
          {subtitle && <span className={styles.subtitle}>{subtitle}</span>}
          {details && <span className={styles.details}>{details}</span>}
        </div>
      </div>
      <div className={styles.right}>
        <span className={`${styles.amount} ${isPositive ? styles.amountPos : ''} tabular-nums`}>
          {amount}
        </span>
        {amountSub && <span className={`${styles.subAmount} tabular-nums`}>{amountSub}</span>}
        {action && !onClick && <span className={styles.rowAction}>{action}</span>}
      </div>
    </Row>
  );
}

/**
 * Date-grouped activity list (Wealthsimple-style) with date headers,
 * left type icon tiles, and right-aligned amounts + unit metadata.
 */
export function ActivityFeed({
  transactions = [],
  accounts = [],
  hideBalances = false,
  showAccount = true,
  fxRate = null,
}) {
  const brokerageLabel = useBrokerageLabel();
  const txMoney = useTxMoney(fxRate);
  const [selectedTx, setSelectedTx] = useState(null);
  const accountsById = useMemo(
    () => new Map(accounts.map((account) => [account.id, account])),
    [accounts]
  );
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
          <ActivityFeedRows>
            {group.items.map((tx) => {
              const meta = getActivityMeta(tx);
              const isPos = Number(tx.totalAmount) > 0;
              const subParts = [];
              const account = accountsById.get(tx.accountId);
              const cleanAcct = account
                ? getAccountDisplayName(account)
                : tx.accountName
                  ? getAccountDisplayName(tx.accountName)
                  : '';
              if (showAccount && cleanAcct) subParts.push(cleanAcct);
              if (showAccount && tx.brokerageName) subParts.push(brokerageLabel(tx.brokerageName));
              if (!showAccount && tx.transactionType) {
                subParts.push(formatTransactionType(tx.transactionType));
              }

              const rightSub =
                tx.quantity && tx.price && !hideBalances
                  ? `${formatQuantity(tx.quantity)} @ ${txMoney(tx, tx.price, { code: false })}`
                  : '';

              return (
                <ActivityFeedRow
                  key={tx.id}
                  title={meta.title}
                  subtitle={subParts.length > 0 ? subParts.join(' · ') : null}
                  amount={
                    hideBalances
                      ? '$••••'
                      : txMoney(tx, tx.totalAmount, { signed: true })
                  }
                  amountSub={rightSub}
                  icon={meta.icon}
                  iconTone={meta.iconTone}
                  isPositive={isPos}
                  onClick={() => setSelectedTx(tx)}
                />
              );
            })}
          </ActivityFeedRows>
        </section>
      ))}
      <TransactionDetailModal
        tx={selectedTx}
        accounts={accounts}
        onClose={() => setSelectedTx(null)}
        hideBalances={hideBalances}
        fxRate={fxRate}
      />
    </div>
  );
}
