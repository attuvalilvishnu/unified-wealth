'use client';

import { startTransition, useMemo, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FileText,
  Link2,
  RefreshCw,
  Settings,
  Settings2,
  Unlink,
  Upload,
} from 'lucide-react';
import { ActionMenu } from '@/components/common/ActionMenu';
import { BrokerageTabs } from '@/components/common/BrokerageTabs';
import { BrokerageIllustration, CsvIllustration } from '@/components/common/EmptyIllustrations';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { Modal } from '@/components/common/Modal';
import { RelativeTime } from '@/components/common/RelativeTime';
import { usePreferences } from '@/components/layout/PreferencesContext';
import {
  REGISTERED_ACCOUNT_TYPES,
  buildRegisteredContributions,
  scopeContributionsToBrokerage,
  getExcludedTransferIdsServerSnapshot,
  getExcludedTransferIdsSnapshot,
  subscribeExcludedTransferIds,
  toggleExcludedTransferId,
} from '@/lib/portfolio/contributions';
import {
  compareBrokerages,
  isWaitingForAccounts,
  sortByBrokerage,
  WAITING_FOR_ACCOUNTS_NOTE,
} from '@/lib/portfolio/brokerages';
import { computeEstimatedAccountReturns } from '@/lib/portfolio/calculator';
import {
  cleanAccountLabel,
  formatAccountBrokerLabel,
  getAccountCategory,
  getInvestedAccountIds,
} from '@/lib/portfolio/accountLabel';
import { maskAccountNumber } from '@/lib/portfolio/accountNumber';
import { formatCurrency, formatShortDate } from '@/utils/format';
import {
  buildContributionRoom,
  getRoomOverridesServerSnapshot,
  getRoomOverridesSnapshot,
  getRoomStatus,
  subscribeRoomOverrides,
} from '@/lib/portfolio/contributionLimits';
import { RoomLeft } from '@/components/common/RoomLeft';
import { ContributionUploadModal } from './ContributionUploadModal';
import styles from './AccountsView.module.css';

function statusTone(status) {
  if (status === 'connected') return 'emerald';
  if (status === 'needs_reauth' || status === 'error') return 'red';
  if (status === 'manual') return 'blue';
  return 'neutral';
}

const ACCOUNT_CATEGORY_ORDER = ['TFSA', 'RRSP', 'FHSA', 'RESP', 'Crypto', 'Cash', 'Others'];

export function AccountsView({
  initialCraUploadOpen = false,
  onContributionsSaved,
  connections = [],
  accounts = [],
  holdings = [],
  transactions = [],
  contributionEntries = [],
  fxRate = null,
  isSample = false,
  initialTab = 'accounts',
  onConnectBrokerage,
  onSyncAll,
  onDisconnect,
  onOpenCsvModal,
}) {
  const { displayCurrency, hideBalances } = usePreferences();
  const maskCurrency = (amount, currency = displayCurrency) =>
    hideBalances ? '$••••••' : formatCurrency(amount, currency);
  const [busyAction, setBusyAction] = useState(null);
  const [manageChoice, setManageChoice] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [brokerageFilter, setBrokerageFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [hideZeroBalance, setHideZeroBalance] = useState(true);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewTypeFilter, setReviewTypeFilter] = useState('ALL');
  const [transferOverrides, setTransferOverrides] = useState({});
  const router = useRouter();
  const [nicknameOverrides, setNicknameOverrides] = useState({});
  const [accountDetailsId, setAccountDetailsId] = useState(null);
  const [nicknameDraft, setNicknameDraft] = useState('');
  const [savingNickname, setSavingNickname] = useState(false);
  const [savedEntries, setSavedEntries] = useState(contributionEntries);
  const [contribModalOpen, setContribModalOpen] = useState(initialCraUploadOpen);
  const [contribTableCollapsed, setContribTableCollapsed] = useState(false);
  const [collapsedCategories, setCollapsedCategories] = useState({});
  const [activeTab, setActiveTab] = useState(() =>
    initialTab === 'history' ? 'history' : 'accounts'
  );

  const effectiveAccounts = useMemo(
    () =>
      accounts.map((acct) => {
        if (!Object.prototype.hasOwnProperty.call(nicknameOverrides, acct.id)) {
          return acct;
        }
        const nick = nicknameOverrides[acct.id];
        return {
          ...acct,
          nickname: nick,
          accountName: cleanAccountLabel({
            ...acct,
            nickname: nick,
            accountName: acct.rawAccountName || acct.accountName,
          }),
        };
      }),
    [accounts, nicknameOverrides]
  );

  const accountsWithReturn = useMemo(() => {
    const investedAccountIds = getInvestedAccountIds(holdings);
    return computeEstimatedAccountReturns({
      accounts: effectiveAccounts,
      holdings,
      transactions,
      fxRate,
      displayCurrency,
    }).map((acct) => ({
      ...acct,
      shortLabel: cleanAccountLabel(acct),
      category: getAccountCategory(acct, investedAccountIds),
    }));
  }, [effectiveAccounts, holdings, transactions, fxRate, displayCurrency]);
  const accountDetailsAccount =
    accountsWithReturn.find((acct) => acct.id === accountDetailsId) || null;

  const openAccountDetails = (acct) => {
    setErrorMsg('');
    setAccountDetailsId(acct.id);
    setNicknameDraft(acct.nickname || acct.shortLabel);
  };

  const closeAccountDetails = () => {
    setAccountDetailsId(null);
    setNicknameDraft('');
    setErrorMsg('');
  };

  const handleSaveNickname = async (acct) => {
    if (!acct?.id || savingNickname) return;
    const trimmed = nicknameDraft.trim().slice(0, 60);
    const nextNickname = trimmed.length > 0 ? trimmed : null;
    setSavingNickname(true);
    setErrorMsg('');
    setNicknameOverrides((prev) => ({ ...prev, [acct.id]: nextNickname }));

    if (isSample) {
      setSavingNickname(false);
      return;
    }

    try {
      const res = await fetch('/api/accounts/nickname', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: acct.id, nickname: nextNickname }),
      });
      if (!res.ok) {
        throw new Error('Could not save account nickname.');
      }
      // Reloads this page and drops the copies kept of the others, which show the old name.
      startTransition(() => {
        router.refresh();
        setNicknameOverrides((prev) => {
          const copy = { ...prev };
          delete copy[acct.id];
          return copy;
        });
      });
    } catch (err) {
      setNicknameOverrides((prev) => {
        const copy = { ...prev };
        delete copy[acct.id];
        return copy;
      });
      setErrorMsg(err?.message || 'Could not save account nickname.');
    } finally {
      setSavingNickname(false);
    }
  };

  const excludedTransferIds = useSyncExternalStore(
    subscribeExcludedTransferIds,
    getExcludedTransferIdsSnapshot,
    getExcludedTransferIdsServerSnapshot
  );

  const autoOnlyContributions = useMemo(
    () =>
      buildRegisteredContributions({
        accounts: effectiveAccounts,
        transactions,
        manualEntries: [],
        fxRate,
        targetCurrency: displayCurrency,
        excludedTransactionIds: excludedTransferIds,
        excludedOverrides: transferOverrides,
      }),
    [effectiveAccounts, transactions, fxRate, displayCurrency, excludedTransferIds, transferOverrides]
  );

  const contributions = useMemo(
    () =>
      buildRegisteredContributions({
        accounts: effectiveAccounts,
        transactions,
        manualEntries: savedEntries,
        fxRate,
        targetCurrency: displayCurrency,
        excludedTransactionIds: excludedTransferIds,
        excludedOverrides: transferOverrides,
      }),
    [
      effectiveAccounts,
      transactions,
      savedEntries,
      fxRate,
      displayCurrency,
      excludedTransferIds,
      transferOverrides,
    ]
  );

  const shownContributions = useMemo(
    () =>
      brokerageFilter === 'ALL'
        ? contributions
        : scopeContributionsToBrokerage(contributions, brokerageFilter),
    [contributions, brokerageFilter]
  );

  const roomOverrides = useSyncExternalStore(
    subscribeRoomOverrides,
    getRoomOverridesSnapshot,
    getRoomOverridesServerSnapshot
  );

  const contributionRoom = useMemo(
    () =>
      buildContributionRoom({
        contributions,
        overrides: roomOverrides,
        fxRate,
        targetCurrency: displayCurrency,
      }),
    [contributions, roomOverrides, fxRate, displayCurrency]
  );

  const handleToggleTransferFlag = async (item) => {
    if (!item?.rawId) return;
    const txId = item.rawId;
    const nextExcluded = !item.isManualTransfer;

    setTransferOverrides((prev) => ({ ...prev, [txId]: nextExcluded }));

    if (isSample) {
      toggleExcludedTransferId(txId);
      return;
    }

    try {
      const res = await fetch('/api/transactions/transfer', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactionId: txId, isTransferExcluded: nextExcluded }),
      });
      if (!res.ok) {
        throw new Error('Failed updating transfer flag');
      }
    } catch (err) {
      setTransferOverrides((prev) => {
        const copy = { ...prev };
        delete copy[txId];
        return copy;
      });
      setErrorMsg(err?.message || 'Could not update transfer exclusion.');
    }
  };

  const reviewedCashflows = useMemo(() => {
    const list = shownContributions.cashflowTransactions || [];
    if (reviewTypeFilter === 'ALL') return list;
    return list.filter((item) => item.accountType === reviewTypeFilter);
  }, [shownContributions.cashflowTransactions, reviewTypeFilter]);

  const isShown = (item) =>
    brokerageFilter === 'ALL' || (item.brokerageName || 'Other') === brokerageFilter;
  const sortedConnections = sortByBrokerage(connections);
  // A connection that stopped working shows its Reconnect button without having to look for it.
  const manageOpen =
    manageChoice ??
    connections.some(
      (conn) =>
        conn.lastErrorMessage || !['connected', 'manual'].includes(conn.connectionStatus)
    );
  const shownAccounts = effectiveAccounts.filter(isShown);

  const zeroBalanceCount = shownAccounts.filter(
    (acct) => Number(acct.totalBalance || 0) === 0 && Number(acct.cashBalance || 0) === 0
  ).length;

  const visibleBaseAccounts = useMemo(() => {
    if (!hideZeroBalance) return accountsWithReturn;
    const nonZero = accountsWithReturn.filter(
      (acct) => Number(acct.totalBalance || 0) !== 0 || Number(acct.cashBalance || 0) !== 0
    );
    return nonZero.length > 0 ? nonZero : accountsWithReturn;
  }, [accountsWithReturn, hideZeroBalance]);

  const brokerageNames = useMemo(
    () =>
      [...new Set(visibleBaseAccounts.map((acct) => acct.brokerageName || 'Other'))].sort(
        compareBrokerages
      ),
    [visibleBaseAccounts]
  );

  const brokerageScopedAccounts = useMemo(() => {
    if (brokerageFilter === 'ALL') return visibleBaseAccounts;
    return visibleBaseAccounts.filter(
      (acct) => (acct.brokerageName || 'Other') === brokerageFilter
    );
  }, [visibleBaseAccounts, brokerageFilter]);

  const handleBrokerageChange = (name) => {
    setBrokerageFilter(name);
    // A type of account the brokerage does not have would leave an empty list.
    const has = visibleBaseAccounts.some(
      (acct) =>
        (name === 'ALL' || (acct.brokerageName || 'Other') === name) && acct.category === typeFilter
    );
    if (!has) setTypeFilter('ALL');
  };

  const typeOptions = useMemo(() => {
    const counts = new Map();
    for (const acct of brokerageScopedAccounts) {
      const cat = acct.category;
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
        : brokerageScopedAccounts.filter((acct) => acct.category === typeFilter);
    return [...list].sort(
      (a, b) => Number(b.totalBalance || 0) - Number(a.totalBalance || 0)
    );
  }, [brokerageScopedAccounts, typeFilter]);

  const groupedAccounts = useMemo(() => {
    const groups = new Map();
    for (const acct of filteredAccounts) {
      const cat = acct.category;
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push(acct);
    }
    return ACCOUNT_CATEGORY_ORDER.filter((cat) => groups.has(cat)).map((cat) => ({
      category: cat,
      items: groups.get(cat),
    }));
  }, [filteredAccounts]);

  const renderContributionSummary = (accountType) => {
    if (brokerageFilter !== 'ALL') return null;

    const row = contributions.byType.find((item) => item.accountType === accountType);
    const room = contributionRoom.find((item) => item.accountType === accountType);
    if (!row && !room) return null;

    const pct =
      room && room.limit > 0 ? Math.min(100, (room.contributed / room.limit) * 100) : 0;

    return (
      <div className={styles.groupContributionSummary} aria-label={`${accountType} contribution summary`}>
        <div className={styles.groupContributionMetrics}>
          <div>
            <span className={styles.statLabel}>Total contributed</span>
            <strong className={`${styles.groupContributionTotal} tabular-nums`}>
              {maskCurrency(row?.totalContributions || 0, displayCurrency)}
            </strong>
          </div>
          {room && (
            <>
              <div>
                <span className={styles.statLabel}>
                  {room.year} {accountType === 'RESP' ? 'grant target' : 'room'}
                </span>
                <strong className={`${styles.groupContributionValue} tabular-nums`}>
                  {room.limit != null ? maskCurrency(room.limit, displayCurrency) : '—'}
                </strong>
              </div>
              <div>
                <span className={styles.statLabel}>
                  {accountType === 'RESP' ? 'Grant left' : 'Available room'}
                  {room.isEstimate && ' (estimate)'}
                </span>
                <strong
                  className={`${styles.groupContributionValue} ${styles.roomValue} tabular-nums`}
                  data-status={getRoomStatus(room)}
                >
                  {room.remaining != null ? maskCurrency(room.remaining, displayCurrency) : '—'}
                </strong>
              </div>
            </>
          )}
        </div>
        {room && (
          <div className={styles.groupContributionRoom}>
            {room.limit != null && (
              <div className={styles.contribBarTrack}>
                <div
                  className={`${styles.contribBarFill} ${
                    ['full', 'over'].includes(getRoomStatus(room))
                      ? styles.roomBarOver : ''
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            )}
            <div className={styles.groupContributionMeta}>
              <span className={`${styles.contribSubBrokerage} tabular-nums`}>
                {room.limit != null
                  ? `${maskCurrency(room.contributed, displayCurrency)} / ${maskCurrency(room.limit, displayCurrency)}`
                  : `${maskCurrency(room.contributed, displayCurrency)} contributed in ${room.year}`}
              </span>
              {room.isPersonal && accountType !== 'RESP' && (
                <span className={styles.roomUpdated} title={room.note}>
                  <Check size={13} aria-hidden="true" />
                  {room.year} updated from CRA
                </span>
              )}
              {!room.isPersonal && accountType !== 'RESP' && (
                <button
                  type="button"
                  className={styles.roomInlineBtn}
                  title={room.note}
                  onClick={() => setContribModalOpen(true)}
                >
                  Add CRA document
                </button>
              )}
            </div>
            {!room.isPersonal && accountType !== 'RESP' && (
              <span className={styles.contribSubBrokerage}>{room.note}</span>
            )}
            {room.lifetimeRemaining != null && (
              <span className={styles.contribSubBrokerage}>
                Lifetime left: {maskCurrency(room.lifetimeRemaining, displayCurrency)}
              </span>
            )}
            {accountType === 'RESP' && getRoomStatus(room) === 'full' && (
              <div className={styles.roomOverWarn}>
                Full grant reached for {room.year}. Adding more earns no extra grant.
              </div>
            )}
            {room.overContributed > 0 && (
              <div className={styles.roomOverWarn}>
                Over by {maskCurrency(room.overContributed, displayCurrency)} — do not add more, and check with the CRA
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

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
      <div className={styles.topRow}>
        <header className={styles.header}>
          <h1 className={styles.h1}>Accounts</h1>

          <div className={styles.actions}>
            {onSyncAll && (
              <Button
                variant="secondary"
                size="sm"
                disabled={busyAction !== null}
                onClick={() => handleAction('sync', onSyncAll)}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>{busyAction === 'sync' ? 'Syncing…' : 'Sync'}</span>
              </Button>
            )}
            <ActionMenu
              label={busyAction === 'connect' ? 'Opening…' : 'Add'}
              disabled={busyAction !== null}
              items={[
                onConnectBrokerage && {
                  label: 'Connect a brokerage',
                  detail: 'Link Wealthsimple or Questrade, read-only',
                  icon: Link2,
                  onSelect: () => handleAction('connect', () => onConnectBrokerage()),
                },
                onOpenCsvModal && {
                  label: 'Import a brokerage statement',
                  detail: 'PDF, or a CSV file',
                  icon: Upload,
                  onSelect: onOpenCsvModal,
                },
                {
                  label: 'Upload a CRA document',
                  detail: 'PDF with your contributions',
                  icon: FileText,
                  onSelect: () => setContribModalOpen(true),
                },
              ].filter(Boolean)}
            />
          </div>
        </header>

        {connections.length === 0 ? (
          <p className={styles.subtitle}>
            Read-only SnapTrade connections for Wealthsimple & Questrade, plus CSV/manual accounts
            {isSample ? ' (Sample Data)' : ''}.
          </p>
        ) : (
          <div className={styles.connLine}>
            {isSample && <Badge tone="amber">Sample Data</Badge>}
            {sortedConnections.map((conn) => (
              <span key={conn.id} className={styles.connStatus}>
                <span
                  className={styles.connDot}
                  data-tone={isWaitingForAccounts(conn) ? 'amber' : statusTone(conn.connectionStatus)}
                  aria-hidden="true"
                />
                <strong>{conn.brokerageName}</strong>
                <span>
                  {conn.connectionStatus === 'needs_reauth' ? (
                    'needs to reconnect'
                  ) : conn.connectionStatus === 'disconnected' ? (
                    'disconnected'
                  ) : isWaitingForAccounts(conn) ? (
                    <span title={WAITING_FOR_ACCOUNTS_NOTE}>waiting for accounts</span>
                  ) : (
                    <>
                      synced <RelativeTime date={conn.lastSyncedAt} />
                    </>
                  )}
                </span>
              </span>
            ))}
            <button
              type="button"
              className={styles.connManage}
              aria-expanded={manageOpen}
              aria-controls="brokerage-connections"
              onClick={() => setManageChoice(!manageOpen)}
            >
              {manageOpen ? 'Hide' : 'Manage'}
            </button>
          </div>
        )}

        {connections.length > 0 && manageOpen && (
          <section
            id="brokerage-connections"
            aria-label="Brokerage connections"
            className={styles.connectionsSide}
          >
            {sortedConnections.map((conn) => (
              <Card key={conn.id} className={styles.connCardCompact}>
                <div className={styles.connCompactRow}>
                  <div className={styles.connCompactLeft}>
                    <span className={styles.connAvatar} aria-hidden="true">
                      {(conn.brokerageName || 'B').charAt(0).toUpperCase()}
                    </span>
                    <div className={styles.connTitleWrap}>
                      <div className={styles.connTitleLine}>
                        <h2 className={styles.connNameCompact}>{conn.brokerageName}</h2>
                        <Badge tone={statusTone(conn.connectionStatus)} dot>
                          {conn.connectionStatus === 'needs_reauth'
                            ? 'Re-auth'
                            : conn.connectionStatus}
                        </Badge>
                      </div>
                      <p className={styles.connMetaCompact}>
                        {isWaitingForAccounts(conn) ? (
                          WAITING_FOR_ACCOUNTS_NOTE
                        ) : (
                          <>
                            Synced <RelativeTime date={conn.lastSyncedAt} />
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className={styles.connActionsCompact}>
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
                        {conn.connectionStatus === 'needs_reauth' ? (
                          <RefreshCw size={12} />
                        ) : (
                          <Settings2 size={12} />
                        )}
                        <span>
                          {conn.connectionStatus === 'needs_reauth' ? 'Reconnect' : 'Manage'}
                        </span>
                      </Button>
                    )}
                    {conn.provider === 'snaptrade' &&
                      conn.connectionStatus !== 'disconnected' &&
                      onDisconnect && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className={styles.connDisconnectBtn}
                          aria-label={`Disconnect ${conn.brokerageName}`}
                          title={`Disconnect ${conn.brokerageName}`}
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
                </div>

                {conn.lastErrorMessage && (
                  <p className={styles.connMetaCompact} style={{ color: '#f87171' }}>
                    {conn.lastErrorMessage}
                  </p>
                )}
              </Card>
            ))}
          </section>
        )}
      </div>

      {errorMsg && <div className={styles.errorBanner}>{errorMsg}</div>}

      <RoomLeft
        room={contributionRoom}
        accounts={accounts}
        onAddDocument={() => setContribModalOpen(true)}
      />

      {connections.length === 0 && (
        <section aria-label="Brokerage connections">
          <Card>
            <EmptyState
              illustration={<BrokerageIllustration />}
              title="No brokerages connected yet"
              description="Link Wealthsimple or Questrade via SnapTrade read-only portal, or import a statement."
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
                      Import a statement
                    </Button>
                  )}
                </>
              }
            />
          </Card>
        </section>
      )}

      <BrokerageTabs
        brokerages={brokerageNames}
        value={brokerageFilter}
        onChange={handleBrokerageChange}
      />

      <div className={styles.viewTabs} role="tablist" aria-label="Accounts views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'accounts'}
          className={`${styles.viewTab} ${activeTab === 'accounts' ? styles.viewTabActive : ''}`}
          onClick={() => setActiveTab('accounts')}
        >
          Accounts ({shownAccounts.length})
        </button>
        {contributions.years.length > 0 && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            className={`${styles.viewTab} ${activeTab === 'history' ? styles.viewTabActive : ''}`}
            onClick={() => setActiveTab('history')}
          >
            Contribution History ({shownContributions.years.length} yrs)
          </button>
        )}
      </div>

      {activeTab === 'history' && contributions.years.length > 0 && (
        <section aria-label="Registered account contributions" className={styles.contribSection}>
            <Card
              title="Contributions by Year & Account"
              subtitle={`Gross deposits & contributions (${displayCurrency})`}
              actions={
                <div className={styles.contribActionsRow}>
                  {!contribTableCollapsed && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setReviewOpen((open) => !open)}
                    >
                      {reviewOpen
                        ? 'Hide Details'
                        : `Review Transfers (${shownContributions.cashflowTransactions.length})`}
                    </Button>
                  )}
                  <button
                    type="button"
                    className={styles.collapseIconBtn}
                    aria-expanded={!contribTableCollapsed}
                    aria-label={`${contribTableCollapsed ? 'Expand' : 'Collapse'} contributions table`}
                    title={contribTableCollapsed ? 'Expand' : 'Collapse'}
                    onClick={() => setContribTableCollapsed((c) => !c)}
                  >
                    {contribTableCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                  </button>
                </div>
              }
            >
              {!contribTableCollapsed && shownContributions.years.length === 0 && (
                <p className={styles.contribEmpty}>No contributions recorded for {brokerageFilter}.</p>
              )}
              {!contribTableCollapsed && shownContributions.years.length > 0 && (
              <>
              <div className={styles.contribTableWrap}>
                <table className={styles.contribTable}>
                  <thead>
                    <tr>
                      <th>Account</th>
                      {shownContributions.years.map((yr) => (
                        <th key={`cth-${yr}`} className={styles.numCol}>
                          {yr}
                        </th>
                      ))}
                      <th className={styles.numCol}>Total Contributed</th>
                      <th className={styles.numCol}>Net</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownContributions.byType.flatMap((group) => {
                      const rows = [
                        <tr key={`ctr-${group.accountType}`} className={styles.contribGroupRow}>
                          <td>
                            <strong>{group.accountType}</strong>
                            {group.accounts.length === 1 && (
                              <span className={styles.contribSubBrokerage}>
                                {' '}
                                ({group.accounts[0].brokerageName})
                              </span>
                            )}
                          </td>
                          {shownContributions.years.map((yr) => {
                            const bucket = group.byYearMap[yr];
                            const amt = bucket?.contributions || 0;
                            const tagLabel =
                              bucket?.sourceMode === 'override'
                                ? 'Adjusted'
                                : bucket?.sourceMode === 'verified'
                                  ? 'Verified'
                                  : bucket?.sourceMode === 'cra'
                                    ? 'CRA'
                                    : bucket?.sourceMode === 'combined' || bucket?.sourceMode === 'manual'
                                      ? 'Manual'
                                      : null;
                            return (
                              <td key={`ctd-${group.accountType}-${yr}`} className={`${styles.numCol} tabular-nums`}>
                                {amt > 0 ? (
                                  <span className={styles.contribCellInner}>
                                    <span>{formatCurrency(amt, displayCurrency)}</span>
                                    {tagLabel && (
                                      <span
                                        className={styles.contribSourceTag}
                                        title={
                                          bucket.sourceMode === 'cra' && bucket.autoContributions > 0
                                            ? `Your brokerages show ${formatCurrency(bucket.autoContributions, displayCurrency)}`
                                            : undefined
                                        }
                                      >
                                        {tagLabel}
                                      </span>
                                    )}
                                  </span>
                                ) : (
                                  '—'
                                )}
                              </td>
                            );
                          })}
                          <td className={`${styles.numCol} tabular-nums`}>
                            <strong>{formatCurrency(group.totalContributions, displayCurrency)}</strong>
                          </td>
                          <td className={`${styles.numCol} tabular-nums`}>
                            {formatCurrency(group.netContributions, displayCurrency)}
                          </td>
                        </tr>,
                      ];

                      if (group.accounts.length >= 2) {
                        for (const acct of group.accounts) {
                          rows.push(
                            <tr key={`ctsa-${acct.accountId}`} className={styles.contribSubRow}>
                              <td>
                                <Link
                                  href={`/accounts/${encodeURIComponent(acct.accountId)}`}
                                  className={styles.contribAcctLink}
                                >
                                  {acct.brokerageName} · {acct.accountName}
                                </Link>
                              </td>
                              {shownContributions.years.map((yr) => {
                                const amt = acct.byYearMap[yr]?.contributions || 0;
                                return (
                                  <td
                                    key={`ctsa-${acct.accountId}-${yr}`}
                                    className={`${styles.numCol} tabular-nums`}
                                  >
                                    {amt > 0 ? formatCurrency(amt, displayCurrency) : '—'}
                                  </td>
                                );
                              })}
                              <td className={`${styles.numCol} tabular-nums`}>
                                {formatCurrency(acct.totalContributions, displayCurrency)}
                              </td>
                              <td className={`${styles.numCol} tabular-nums`}>
                                {formatCurrency(acct.netContributions, displayCurrency)}
                              </td>
                            </tr>
                          );
                        }
                      }

                      if (group.manualEntries?.length > 0 && group.accounts.length >= 1) {
                        const manualTotal = group.manualEntries.reduce((s, e) => s + e.amount, 0);
                        rows.push(
                          <tr key={`ctsm-${group.accountType}`} className={styles.contribSubRow}>
                            <td>
                              <span className={styles.contribSubBrokerage}>
                                CRA / Manual Adjustments ({group.manualEntries.length})
                              </span>
                            </td>
                            {shownContributions.years.map((yr) => {
                              const bucket = group.byYearMap[yr];
                              const amt = bucket?.manualContributions || 0;
                              return (
                                <td
                                  key={`ctsm-${group.accountType}-${yr}`}
                                  className={`${styles.numCol} tabular-nums`}
                                >
                                  {amt > 0 ? formatCurrency(amt, displayCurrency) : '—'}
                                </td>
                              );
                            })}
                            <td className={`${styles.numCol} tabular-nums`}>
                              {formatCurrency(manualTotal, displayCurrency)}
                            </td>
                            <td className={`${styles.numCol} tabular-nums`}>—</td>
                          </tr>
                        );
                      }

                      return rows;
                    })}
                  </tbody>
                  <tfoot>
                    <tr className={styles.contribTotalRow}>
                      <td>Total Registered</td>
                      {shownContributions.years.map((yr) => {
                        const amt = shownContributions.totals.byYearMap[yr]?.contributions || 0;
                        return (
                          <td key={`ctot-${yr}`} className={`${styles.numCol} tabular-nums`}>
                            {amt > 0 ? formatCurrency(amt, displayCurrency) : '—'}
                          </td>
                        );
                      })}
                      <td className={`${styles.numCol} tabular-nums`}>
                        {formatCurrency(shownContributions.totals.totalContributions, displayCurrency)}
                      </td>
                      <td className={`${styles.numCol} tabular-nums`}>
                        {formatCurrency(shownContributions.totals.netContributions, displayCurrency)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className={styles.contribNote}>
                RRSP follows the CRA contribution year (first 60 days — e.g. Jan 1 to Mar 2, 2026 — count toward the prior year). Account-to-account transfers (e.g. RRSP-to-RRSP 146(16) transfers, in-kind stock moves, and matched same-type transfers) are automatically excluded from contributions. Use &ldquo;Review Transfers&rdquo; to exclude any other internal transfer.
                {brokerageFilter !== 'ALL' && savedEntries.length > 0 &&
                  ' CRA and manual entries are not tied to a brokerage, so they are only counted under All.'}
              </p>

              {reviewOpen && (
                <div className={styles.reviewPanel}>
                  <div className={styles.reviewHeader}>
                    <span className={styles.reviewTitle}>
                      Registered Cashflows &amp; Transfers ({reviewedCashflows.length})
                    </span>
                    <div className={styles.filterGroup} role="group" aria-label="Filter transfers by account type">
                      {['ALL', 'TFSA', 'FHSA', 'RRSP', 'RESP'].map((t) => (
                        <button
                          key={`rev-f-${t}`}
                          type="button"
                          className={`${styles.filterPill} ${
                            reviewTypeFilter === t ? styles.filterPillActive : ''
                          }`}
                          onClick={() => setReviewTypeFilter(t)}
                        >
                          {t === 'ALL' ? 'All' : t}
                        </button>
                      ))}
                    </div>
                  </div>

                  {reviewedCashflows.length === 0 ? (
                    <p className={styles.contribEmpty}>No cashflow transactions in this filter.</p>
                  ) : (
                    <div className={styles.contribTableWrap}>
                      <table className={styles.contribTable}>
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Account</th>
                            <th>Description</th>
                            <th className={styles.numCol}>Amount</th>
                            <th>Status</th>
                            <th className={styles.numCol}>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {reviewedCashflows.map((item) => {
                            const canToggle =
                              item.rawId &&
                              item.kind !== 'grant' &&
                              (!item.isAutoTransfer || item.isManualTransfer);
                            const badgeTone =
                              item.kind === 'contribution'
                                ? 'emerald'
                                : item.kind === 'grant'
                                  ? 'blue'
                                  : item.kind === 'withdrawal'
                                    ? 'red'
                                    : 'neutral';
                            const statusLabel =
                              item.kind === 'contribution'
                                ? 'Contribution'
                                : item.kind === 'grant'
                                  ? 'RESP Grant'
                                  : item.kind === 'withdrawal'
                                    ? 'Withdrawal'
                                    : 'Transfer (Excluded)';

                            return (
                              <tr key={`rev-row-${item.id}`}>
                                <td className="tabular-nums">
                                  {formatShortDate(item.transactionDate)}
                                  {item.accountType === 'RRSP' &&
                                    item.year !== item.transactionDate.slice(0, 4) && (
                                      <span className={styles.contribSubBrokerage}>
                                        {' '}
                                        (Tax yr {item.year})
                                      </span>
                                    )}
                                </td>
                                <td>
                                  <strong>{item.accountType}</strong> · {item.brokerageName}
                                </td>
                                <td className={styles.reviewDesc} title={item.description}>
                                  {item.description}
                                </td>
                                <td className={`${styles.numCol} tabular-nums`}>
                                  {formatCurrency(item.amount, displayCurrency)}
                                </td>
                                <td>
                                  <Badge tone={badgeTone}>{statusLabel}</Badge>
                                </td>
                                <td className={styles.numCol}>
                                  {canToggle ? (
                                    <button
                                      type="button"
                                      className={styles.reviewActionBtn}
                                      onClick={() => handleToggleTransferFlag(item)}
                                    >
                                      {item.isManualTransfer
                                        ? 'Count as Contribution'
                                        : 'Mark as Transfer'}
                                    </button>
                                  ) : (
                                    <span className={styles.contribSubBrokerage}>Auto</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
              </>
              )}
            </Card>
        </section>
      )}

      {activeTab === 'accounts' && (
      <section aria-label="Investment accounts" className={styles.accountsSection}>
        <div className={styles.sectionToolbar}>
          <div>
            <h2 className={styles.sectionHeading}>Investment Accounts</h2>
            <p className={styles.subtitle}>
              {filteredAccounts.length} shown
              {hideZeroBalance && zeroBalanceCount > 0
                ? ` (${zeroBalanceCount} $0.00 hidden)`
                : ` of ${shownAccounts.length} total`}
            </p>
          </div>
          {accounts.length > 0 && (
            <div className={styles.filtersBar}>
              <div className={styles.filterGroup}>
                {typeOptions.length > 1 && (
                  <FilterPillDropdown
                    prefix="Type:"
                    ariaLabel="Filter accounts by type"
                    value={typeFilter}
                    options={[
                      { value: 'ALL', label: 'All Types' },
                      ...typeOptions.map(([cat, count]) => ({
                        value: cat,
                        label: cat,
                        count,
                      })),
                    ]}
                    onChange={setTypeFilter}
                    isActive={typeFilter !== 'ALL'}
                  />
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
            {groupedAccounts.map(({ category, items }) => {
              const isCatCollapsed = Boolean(collapsedCategories[category]);
              return (
              <Card
                key={category}
                title={
                  REGISTERED_ACCOUNT_TYPES.includes(category) ? (
                    <Link
                      href={`/accounts/${category}`}
                      className={styles.categoryLink}
                      title={`View all ${category} accounts`}
                    >
                      {category}
                      <ChevronRight size={14} aria-hidden="true" />
                    </Link>
                  ) : (
                    category
                  )
                }
                subtitle={`${items.length} ${items.length === 1 ? 'account' : 'accounts'}`}
                actions={
                  <button
                    type="button"
                    className={styles.collapseIconBtn}
                    aria-expanded={!isCatCollapsed}
                    aria-label={`${isCatCollapsed ? 'Expand' : 'Collapse'} ${category} accounts`}
                    title={isCatCollapsed ? 'Expand' : 'Collapse'}
                    onClick={() =>
                      setCollapsedCategories((prev) => ({
                        ...prev,
                        [category]: !prev[category],
                      }))
                    }
                  >
                    {isCatCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                  </button>
                }
              >
                {!isCatCollapsed && (
                <>
                {renderContributionSummary(category)}
                <div className={styles.accountsGrid}>
                  {items.map((acct) => {
                    return (
                      <div key={acct.id} className={styles.acctCard}>
                        <div className={styles.acctTop}>
                          <div className={styles.acctTitleCol}>
                            <div className={styles.acctNameRow}>
                              <Link
                                href={`/accounts/${encodeURIComponent(acct.id)}`}
                                className={styles.acctNameLink}
                              >
                                <span className={styles.acctName}>{acct.shortLabel}</span>
                              </Link>
                              <button
                                type="button"
                                className={styles.acctSettingsBtn}
                                onClick={() => openAccountDetails(acct)}
                                aria-label={`Account details for ${acct.shortLabel}`}
                                title="Account details"
                              >
                                <Settings size={15} aria-hidden="true" />
                              </button>
                            </div>
                            <div className={styles.acctMeta}>
                              {formatAccountBrokerLabel(acct)}
                            </div>
                          </div>
                        </div>

                        <div className={styles.acctStats}>
                          <span className={`${styles.acctBalance} tabular-nums`}>
                            {maskCurrency(acct.totalBalance, acct.currency)}
                          </span>
                          {acct.returnPct !== null && !hideBalances && (
                            <span
                              className={`${
                                acct.returnPct >= 0
                                  ? styles.acctReturnPos
                                  : styles.acctReturnNeg
                              } tabular-nums`}
                            >
                              {acct.returnPct >= 0 ? '+ ' : '- '}
                              {Math.abs(acct.returnPct).toFixed(2)}% all time
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                </>
                )}
              </Card>
              );
            })}
          </div>
        )}
      </section>
      )}

      <Modal
        open={Boolean(accountDetailsAccount)}
        onClose={closeAccountDetails}
        title="Account details"
      >
        {accountDetailsAccount && (
          <div className={styles.accountDetailsPanel}>
            <form
              className={styles.accountDetailsNameForm}
              onSubmit={(event) => {
                event.preventDefault();
                handleSaveNickname(accountDetailsAccount);
              }}
            >
              <label htmlFor="account-display-name">Display name</label>
              <div className={styles.accountDetailsNameRow}>
                <input
                  id="account-display-name"
                  type="text"
                  className={styles.renameInput}
                  value={nicknameDraft}
                  placeholder={accountDetailsAccount.shortLabel}
                  onChange={(event) => setNicknameDraft(event.target.value)}
                  maxLength={60}
                />
                <button
                  type="submit"
                  className={styles.renameSaveBtn}
                  disabled={savingNickname}
                >
                  {savingNickname ? 'Saving…' : 'Save display name'}
                </button>
              </div>
              <p className={styles.accountDetailsHelp}>
                Leave blank to use the default account name.
              </p>
            </form>

            {errorMsg && (
              <div className={styles.errorBanner} role="alert">
                {errorMsg}
              </div>
            )}

            <dl className={styles.accountDetailsGrid}>
              <div>
                <dt>Account</dt>
                <dd>{accountDetailsAccount.shortLabel}</dd>
              </div>
              <div>
                <dt>Broker</dt>
                <dd>{accountDetailsAccount.brokerageName || '—'}</dd>
              </div>
              <div>
                <dt>Type</dt>
                <dd>{accountDetailsAccount.accountType || '—'}</dd>
              </div>
              <div>
                <dt>Currency</dt>
                <dd>{accountDetailsAccount.currency || '—'}</dd>
              </div>
              <div>
                <dt>Account number</dt>
                <dd>
                  {maskAccountNumber(accountDetailsAccount.maskedAccountNumber) || 'Not provided'}
                </dd>
              </div>
              <div>
                <dt>Account value</dt>
                <dd>{maskCurrency(accountDetailsAccount.totalBalance, accountDetailsAccount.currency)}</dd>
              </div>
              <div>
                <dt>Available to trade</dt>
                <dd>{maskCurrency(accountDetailsAccount.cashBalance, accountDetailsAccount.currency)}</dd>
              </div>
              <div>
                <dt>Last sync</dt>
                <dd>
                  {accountDetailsAccount.lastSyncedAt ? (
                    <RelativeTime date={accountDetailsAccount.lastSyncedAt} />
                  ) : (
                    'Not available'
                  )}
                </dd>
              </div>
              <div>
                <dt>Sync status</dt>
                <dd>
                  {accountDetailsAccount.connectionStatus ||
                    accountDetailsAccount.syncSource ||
                    '—'}
                </dd>
              </div>
            </dl>
          </div>
        )}
      </Modal>

      <ContributionUploadModal
        open={contribModalOpen}
        onClose={() => setContribModalOpen(false)}
        autoContributions={autoOnlyContributions}
        savedEntries={savedEntries}
        fxRate={fxRate}
        displayCurrency={displayCurrency}
        isSample={isSample}
        onEntriesChange={(entries) => {
          setSavedEntries(entries);
          onContributionsSaved?.();
        }}
      />
    </div>
  );
}
