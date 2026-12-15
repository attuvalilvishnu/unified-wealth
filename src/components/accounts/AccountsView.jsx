'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Link2, RefreshCw, Unlink, Upload } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { RelativeTime } from '@/components/common/RelativeTime';
import { formatCurrency } from '@/utils/format';
import styles from './AccountsView.module.css';

function statusTone(status) {
  if (status === 'connected') return 'emerald';
  if (status === 'needs_reauth' || status === 'error') return 'red';
  if (status === 'manual') return 'blue';
  return 'neutral';
}

const ACCOUNT_CATEGORY_ORDER = ['TFSA', 'RRSP', 'FHSA', 'RESP', 'Others'];

function getAccountCategory(accountType) {
  const upper = String(accountType || '').trim().toUpperCase();
  if (upper === 'TFSA' || upper === 'RRSP' || upper === 'FHSA' || upper === 'RESP') {
    return upper;
  }
  return 'Others';
}

export function AccountsView({
  connections = [],
  accounts = [],
  isSample = false,
  onConnectBrokerage,
  onSyncAll,
  onDisconnect,
  onOpenCsvModal,
}) {
  const [busyAction, setBusyAction] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [brokerageFilter, setBrokerageFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [hideZeroBalance, setHideZeroBalance] = useState(true);

  const zeroBalanceCount = useMemo(
    () =>
      accounts.filter(
        (acct) => Number(acct.totalBalance || 0) === 0 && Number(acct.cashBalance || 0) === 0
      ).length,
    [accounts]
  );

  const visibleBaseAccounts = useMemo(() => {
    if (!hideZeroBalance) return accounts;
    const nonZero = accounts.filter(
      (acct) => Number(acct.totalBalance || 0) !== 0 || Number(acct.cashBalance || 0) !== 0
    );
    return nonZero.length > 0 ? nonZero : accounts;
  }, [accounts, hideZeroBalance]);

  const brokerageOptions = useMemo(() => {
    const counts = new Map();
    for (const acct of visibleBaseAccounts) {
      const name = acct.brokerageName || 'Other';
      counts.set(name, (counts.get(name) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [visibleBaseAccounts]);

  const brokerageScopedAccounts = useMemo(() => {
    if (brokerageFilter === 'ALL') return visibleBaseAccounts;
    return visibleBaseAccounts.filter(
      (acct) => (acct.brokerageName || 'Other') === brokerageFilter
    );
  }, [visibleBaseAccounts, brokerageFilter]);

  const typeOptions = useMemo(() => {
    const counts = new Map();
    for (const acct of brokerageScopedAccounts) {
      const cat = getAccountCategory(acct.accountType);
      counts.set(cat, (counts.get(cat) || 0) + 1);
    }
    return ACCOUNT_CATEGORY_ORDER.filter((cat) => counts.has(cat)).map((cat) => [
      cat,
      counts.get(cat),
    ]);
  }, [brokerageScopedAccounts]);

  const filteredAccounts = useMemo(() => {
    const list =
      typeFilter === 'ALL'
        ? brokerageScopedAccounts
        : brokerageScopedAccounts.filter(
            (acct) => getAccountCategory(acct.accountType) === typeFilter
          );
    return [...list].sort(
      (a, b) => Number(b.totalBalance || 0) - Number(a.totalBalance || 0)
    );
  }, [brokerageScopedAccounts, typeFilter]);

  const groupedAccounts = useMemo(() => {
    const groups = new Map();
    for (const acct of filteredAccounts) {
      const cat = getAccountCategory(acct.accountType);
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push(acct);
    }
    return ACCOUNT_CATEGORY_ORDER.filter((cat) => groups.has(cat)).map((cat) => ({
      category: cat,
      items: groups.get(cat),
    }));
  }, [filteredAccounts]);

  const handleAction = async (key, fn) => {
    if (!fn) return;
    setErrorMsg('');
    setBusyAction(key);
    try {
      await fn();
    } catch (err) {
      setErrorMsg(err.message || 'Operation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.h1}>Accounts & Brokerages</h1>
          <p className={styles.subtitle}>
            Read-only SnapTrade connections for Questrade & Wealthsimple, plus CSV/manual accounts
            {isSample ? ' (Sample Data)' : ''}.
          </p>
        </div>

        <div className={styles.actions}>
          {onOpenCsvModal && (
            <Button variant="secondary" onClick={onOpenCsvModal}>
              <Upload size={15} />
              <span>Import CSV</span>
            </Button>
          )}
          {onSyncAll && (
            <Button
              variant="secondary"
              disabled={busyAction !== null}
              onClick={() => handleAction('sync', onSyncAll)}
            >
              <RefreshCw size={15} />
              <span>{busyAction === 'sync' ? 'Syncing…' : 'Sync All'}</span>
            </Button>
          )}
          {onConnectBrokerage && (
            <Button
              variant="primary"
              disabled={busyAction !== null}
              onClick={() => handleAction('connect', () => onConnectBrokerage())}
            >
              <Link2 size={15} />
              <span>{busyAction === 'connect' ? 'Opening Portal…' : 'Connect Brokerage'}</span>
            </Button>
          )}
        </div>
      </header>

      {errorMsg && <div className={styles.errorBanner}>{errorMsg}</div>}

      <section aria-label="Brokerage connections">
        {connections.length === 0 ? (
          <Card>
            <EmptyState
              icon={<Link2 size={20} />}
              title="No brokerages connected yet"
              description="Link Questrade or Wealthsimple via SnapTrade read-only portal, or import a CSV export."
              actions={
                <>
                  {onConnectBrokerage && (
                    <Button
                      variant="primary"
                      onClick={() => handleAction('connect', () => onConnectBrokerage())}
                    >
                      Connect Brokerage
                    </Button>
                  )}
                  {onOpenCsvModal && (
                    <Button variant="secondary" onClick={onOpenCsvModal}>
                      Import CSV
                    </Button>
                  )}
                </>
              }
            />
          </Card>
        ) : (
          <div className={styles.connectionsGrid}>
            {connections.map((conn) => (
              <Card key={conn.id} className={styles.connCard} interactive>
                <div className={styles.connTop}>
                  <div>
                    <h2 className={styles.connName}>{conn.brokerageName}</h2>
                    <p className={styles.connMeta}>
                      Provider: {conn.provider} · Synced <RelativeTime date={conn.lastSyncedAt} />
                    </p>
                  </div>
                  <Badge tone={statusTone(conn.connectionStatus)} dot>
                    {conn.connectionStatus === 'needs_reauth'
                      ? 'Re-auth Required'
                      : conn.connectionStatus}
                  </Badge>
                </div>

                {conn.lastErrorMessage && (
                  <p className={styles.connMeta} style={{ color: '#f87171' }}>
                    {conn.lastErrorMessage}
                  </p>
                )}

                <div className={styles.connActions}>
                  {conn.provider === 'snaptrade' && onConnectBrokerage && (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busyAction !== null}
                      onClick={() =>
                        handleAction(`reconnect-${conn.id}`, () =>
                          onConnectBrokerage(conn.externalConnectionId)
                        )
                      }
                    >
                      <RefreshCw size={13} />
                      <span>
                        {conn.connectionStatus === 'needs_reauth' ? 'Reconnect' : 'Manage'}
                      </span>
                    </Button>
                  )}
                  {conn.provider === 'snaptrade' &&
                    conn.connectionStatus !== 'disconnected' &&
                    onDisconnect && (
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={busyAction !== null}
                      onClick={() =>
                        handleAction(`disconnect-${conn.id}`, () => onDisconnect(conn.id))
                      }
                    >
                      <Unlink size={13} />
                      <span>Disconnect</span>
                    </Button>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      <section aria-label="Investment accounts" className={styles.accountsSection}>
        <div className={styles.sectionToolbar}>
          <div>
            <h2 className={styles.sectionHeading}>Investment Accounts</h2>
            <p className={styles.subtitle}>
              {filteredAccounts.length} shown
              {hideZeroBalance && zeroBalanceCount > 0
                ? ` (${zeroBalanceCount} $0.00 hidden)`
                : ` of ${accounts.length} total`}
            </p>
          </div>
          {accounts.length > 0 && (
            <div className={styles.filtersBar}>
              <div className={styles.filterGroup} role="group" aria-label="Filter accounts by brokerage">
                {brokerageOptions.length > 1 && (
                  <>
                    <button
                      type="button"
                      className={`${styles.filterPill} ${brokerageFilter === 'ALL' ? styles.filterPillActive : ''}`}
                      onClick={() => setBrokerageFilter('ALL')}
                    >
                      All ({visibleBaseAccounts.length})
                    </button>
                    {brokerageOptions.map(([name, count]) => (
                      <button
                        key={name}
                        type="button"
                        className={`${styles.filterPill} ${brokerageFilter === name ? styles.filterPillActive : ''}`}
                        onClick={() => setBrokerageFilter(name)}
                      >
                        {name} ({count})
                      </button>
                    ))}
                  </>
                )}
                {zeroBalanceCount > 0 && (
                  <button
                    type="button"
                    className={`${styles.filterPill} ${!hideZeroBalance ? styles.filterPillActive : ''}`}
                    onClick={() => setHideZeroBalance((prev) => !prev)}
                  >
                    {hideZeroBalance ? `Show $0.00 (${zeroBalanceCount})` : `Hide $0.00 (${zeroBalanceCount})`}
                  </button>
                )}
              </div>
              {typeOptions.length > 1 && (
                <div className={styles.filterGroup} role="group" aria-label="Filter accounts by type">
                  <button
                    type="button"
                    className={`${styles.filterPill} ${typeFilter === 'ALL' ? styles.filterPillActive : ''}`}
                    onClick={() => setTypeFilter('ALL')}
                  >
                    All Types
                  </button>
                  {typeOptions.map(([cat, count]) => (
                    <button
                      key={cat}
                      type="button"
                      className={`${styles.filterPill} ${typeFilter === cat ? styles.filterPillActive : ''}`}
                      onClick={() => setTypeFilter(cat)}
                    >
                      {cat} ({count})
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {filteredAccounts.length === 0 ? (
          <Card>
            <EmptyState
              title="No investment accounts"
              description="Accounts appear automatically after syncing SnapTrade or importing a CSV."
            />
          </Card>
        ) : (
          <div className={styles.categoryList}>
            {groupedAccounts.map(({ category, items }) => (
              <Card
                key={category}
                title={category}
                subtitle={`${items.length} ${items.length === 1 ? 'account' : 'accounts'}`}
              >
                <div className={styles.accountsGrid}>
                  {items.map((acct) => (
                    <Link
                      key={acct.id}
                      href={`/accounts/${encodeURIComponent(acct.id)}`}
                      className={styles.acctCard}
                    >
                      <div className={styles.acctTop}>
                        <div>
                          <div className={styles.acctName}>{acct.accountName}</div>
                          <div className={styles.acctMeta}>
                            {acct.brokerageName} · {acct.accountType}
                          </div>
                        </div>
                        <Badge tone={statusTone(acct.connectionStatus || acct.syncSource)} dot>
                          {acct.currency}
                        </Badge>
                      </div>

                      <div className={styles.acctStats}>
                        <div>
                          <span className={styles.statLabel}>Total Balance</span>
                          <span className={`${styles.statVal} tabular-nums`}>
                            {formatCurrency(acct.totalBalance, acct.currency)}
                          </span>
                        </div>
                        <div>
                          <span className={styles.statLabel}>Cash</span>
                          <span className={`${styles.statVal} tabular-nums`}>
                            {formatCurrency(acct.cashBalance, acct.currency)}
                          </span>
                        </div>
                        <div>
                          <span className={styles.statLabel}>Last Sync</span>
                          <span className={styles.statVal}>
                            <RelativeTime date={acct.lastSyncedAt} />
                          </span>
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
