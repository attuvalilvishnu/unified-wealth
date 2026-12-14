'use client';

import { useState } from 'react';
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

      <Card title="Investment Accounts" subtitle={`${accounts.length} tracked accounts`}>
        {accounts.length === 0 ? (
          <EmptyState
            title="No investment accounts"
            description="Accounts appear automatically after syncing SnapTrade or importing a CSV."
          />
        ) : (
          <div className={styles.accountsGrid}>
            {accounts.map((acct) => (
              <article key={acct.id} className={styles.acctCard}>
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
              </article>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
