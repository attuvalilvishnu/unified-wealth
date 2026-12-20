'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import {
  ChevronDown,
  ChevronUp,
  Link2,
  RefreshCw,
  Settings,
  Settings2,
  Unlink,
  Upload,
} from 'lucide-react';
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
  buildRegisteredContributions,
  getExcludedTransferIdsServerSnapshot,
  getExcludedTransferIdsSnapshot,
  subscribeExcludedTransferIds,
  toggleExcludedTransferId,
} from '@/lib/portfolio/contributions';
import { computeEstimatedAccountReturns } from '@/lib/portfolio/calculator';
import { cleanAccountLabel, formatAccountBrokerLabel } from '@/lib/portfolio/accountLabel';
import { maskAccountNumber } from '@/lib/portfolio/accountNumber';
import { formatCurrency, formatShortDate } from '@/utils/format';
import {
  buildContributionRoom,
  getRoomOverridesServerSnapshot,
  getRoomOverridesSnapshot,
  setRoomOverride,
  subscribeRoomOverrides,
} from '@/lib/portfolio/contributionLimits';
import { ContributionUploadModal } from './ContributionUploadModal';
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
  const [errorMsg, setErrorMsg] = useState('');
  const [brokerageFilter, setBrokerageFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [hideZeroBalance, setHideZeroBalance] = useState(true);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewTypeFilter, setReviewTypeFilter] = useState('ALL');
  const [transferOverrides, setTransferOverrides] = useState({});
  const [nicknameOverrides, setNicknameOverrides] = useState({});
  const [accountDetailsId, setAccountDetailsId] = useState(null);
  const [nicknameDraft, setNicknameDraft] = useState('');
  const [savingNickname, setSavingNickname] = useState(false);
  const [savedEntries, setSavedEntries] = useState(contributionEntries);
  const [contribModalOpen, setContribModalOpen] = useState(false);
  const [roomEdit, setRoomEdit] = useState(null);
  const [roomDraft, setRoomDraft] = useState('');
  const [collapsedContribCards, setCollapsedContribCards] = useState({});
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
          accountName: nick || acct.rawAccountName || acct.accountName,
        };
      }),
    [accounts, nicknameOverrides]
  );

  const accountsWithReturn = useMemo(
    () =>
      computeEstimatedAccountReturns({
        accounts: effectiveAccounts,
        holdings,
        transactions,
        fxRate,
        displayCurrency,
      }).map((acct) => ({
        ...acct,
        shortLabel: cleanAccountLabel(acct),
      })),
    [effectiveAccounts, holdings, transactions, fxRate, displayCurrency]
  );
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
  const currentRoomYear =
    contributionRoom.find((r) => r.accountType === 'TFSA')?.year ?? contributionRoom[0]?.year;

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
    const list = contributions.cashflowTransactions || [];
    if (reviewTypeFilter === 'ALL') return list;
    return list.filter((item) => item.accountType === reviewTypeFilter);
  }, [contributions.cashflowTransactions, reviewTypeFilter]);

  const zeroBalanceCount = useMemo(
    () =>
      effectiveAccounts.filter(
        (acct) => Number(acct.totalBalance || 0) === 0 && Number(acct.cashBalance || 0) === 0
      ).length,
    [effectiveAccounts]
  );

  const visibleBaseAccounts = useMemo(() => {
    if (!hideZeroBalance) return accountsWithReturn;
    const nonZero = accountsWithReturn.filter(
      (acct) => Number(acct.totalBalance || 0) !== 0 || Number(acct.cashBalance || 0) !== 0
    );
    return nonZero.length > 0 ? nonZero : accountsWithReturn;
  }, [accountsWithReturn, hideZeroBalance]);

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

  const renderContributionSummary = (accountType) => {
    if (brokerageFilter !== 'ALL') return null;

    const row = contributions.byType.find((item) => item.accountType === accountType);
    const room = contributionRoom.find((item) => item.accountType === accountType);
    if (!row && !room) return null;

    const pct =
      room && room.limit > 0 ? Math.min(100, (room.contributed / room.limit) * 100) : 0;
    const editing = roomEdit?.type === accountType;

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
                  {maskCurrency(room.limit, displayCurrency)}
                </strong>
              </div>
              <div>
                <span className={styles.statLabel}>
                  {accountType === 'RESP' ? 'Grant left' : 'Available room'}
                </span>
                <strong className={`${styles.groupContributionValue} tabular-nums`}>
                  {maskCurrency(room.remaining, displayCurrency)}
                </strong>
              </div>
            </>
          )}
        </div>
        {room && (
          <div className={styles.groupContributionRoom}>
            <div className={styles.contribBarTrack}>
              <div
                className={`${styles.contribBarFill} ${
                  room.overContributed > 0 ? styles.roomBarOver : ''
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
            <div className={styles.groupContributionMeta}>
              <span className={`${styles.contribSubBrokerage} tabular-nums`}>
                {maskCurrency(room.contributed, displayCurrency)} /{' '}
                {maskCurrency(room.limit, displayCurrency)} {room.isPersonal ? '(Yours)' : '(CRA)'}
              </span>
              {!editing && (
                <span className={styles.roomInlineActions}>
                  <button
                    type="button"
                    className={styles.roomInlineBtn}
                    onClick={() => {
                      setRoomEdit({ type: accountType });
                      setRoomDraft(
                        room.isPersonal && displayCurrency === 'CAD' ? String(room.limit) : ''
                      );
                    }}
                  >
                    {room.isPersonal ? 'Edit room' : 'Set CRA room'}
                  </button>
                  {room.isPersonal && (
                    <button
                      type="button"
                      className={styles.roomInlineBtn}
                      onClick={() => setRoomOverride(room.year, accountType, null)}
                    >
                      Reset
                    </button>
                  )}
                </span>
              )}
            </div>
            {room.lifetimeRemaining != null && (
              <span className={styles.contribSubBrokerage}>
                Lifetime left: {maskCurrency(room.lifetimeRemaining, displayCurrency)}
              </span>
            )}
            {room.overContributed > 0 && (
              <div className={styles.roomOverWarn}>
                Over by {maskCurrency(room.overContributed, displayCurrency)} — verify with CRA
              </div>
            )}
            {editing && (
              <form
                className={styles.renameForm}
                onSubmit={(event) => {
                  event.preventDefault();
                  const value = Number.parseFloat(roomDraft);
                  setRoomOverride(
                    room.year,
                    accountType,
                    Number.isFinite(value) ? value : null
                  );
                  setRoomEdit(null);
                }}
              >
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  autoFocus
                  aria-label={`${accountType} CRA room for ${room.year}`}
                  placeholder="CAD amount"
                  className={styles.renameInput}
                  value={roomDraft}
                  onChange={(event) => setRoomDraft(event.target.value)}
                />
                <button type="submit" className={styles.renameSaveBtn}>
                  Save
                </button>
                <button
                  type="button"
                  className={styles.renameCancelBtn}
                  onClick={() => setRoomEdit(null)}
                >
                  Cancel
                </button>
              </form>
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
          <div>
            <h1 className={styles.h1}>Accounts & Brokerages</h1>
            <p className={styles.subtitle}>
              Read-only SnapTrade connections for Questrade & Wealthsimple, plus CSV/manual accounts
              {isSample ? ' (Sample Data)' : ''}.
            </p>
          </div>

          <div className={styles.actions}>
            <Button variant="secondary" size="sm" onClick={() => setContribModalOpen(true)}>
              <Upload size={14} />
              <span>Upload CRA / CSV</span>
            </Button>
            {onOpenCsvModal && (
              <Button variant="secondary" size="sm" onClick={onOpenCsvModal}>
                <Upload size={14} />
                <span>Import Brokerage CSV</span>
              </Button>
            )}
            {onSyncAll && (
              <Button
                variant="secondary"
                size="sm"
                disabled={busyAction !== null}
                onClick={() => handleAction('sync', onSyncAll)}
              >
                <RefreshCw size={14} />
                <span>{busyAction === 'sync' ? 'Syncing…' : 'Sync All'}</span>
              </Button>
            )}
            {onConnectBrokerage && (
              <Button
                variant="primary"
                size="sm"
                disabled={busyAction !== null}
                onClick={() => handleAction('connect', () => onConnectBrokerage())}
              >
                <Link2 size={14} />
                <span>{busyAction === 'connect' ? 'Opening Portal…' : 'Connect Brokerage'}</span>
              </Button>
            )}
          </div>
        </header>

        {connections.length > 0 && (
          <section aria-label="Brokerage connections" className={styles.connectionsSide}>
            {connections.map((conn) => (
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
                        Synced <RelativeTime date={conn.lastSyncedAt} />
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

      {connections.length === 0 && (
        <section aria-label="Brokerage connections">
          <Card>
            <EmptyState
              illustration={<BrokerageIllustration />}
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
        </section>
      )}

      <div className={styles.viewTabs} role="tablist" aria-label="Accounts views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'accounts'}
          className={`${styles.viewTab} ${activeTab === 'accounts' ? styles.viewTabActive : ''}`}
          onClick={() => setActiveTab('accounts')}
        >
          Accounts ({effectiveAccounts.length})
        </button>
        {contributions.years.length > 0 && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            className={`${styles.viewTab} ${activeTab === 'history' ? styles.viewTabActive : ''}`}
            onClick={() => setActiveTab('history')}
          >
            Contribution History ({contributions.years.length} yrs)
          </button>
        )}
      </div>

      {(contributions.byType.length > 0 || accounts.length > 0) && (
        <section aria-label="Registered account contributions" className={styles.contribSection}>
          {activeTab === 'overview' && (
            <>
          <div className={styles.sectionToolbar}>
            <div>
              <h2 className={styles.sectionHeading}>
                Registered Contributions &amp; {currentRoomYear} Room
              </h2>
              <p className={styles.subtitle}>
                Annual &amp; cumulative contributions plus remaining CRA room across TFSA, FHSA, RRSP &amp; RESP ({displayCurrency}).
                {contributions.totals.earliestDate
                  ? ` Synced history since ${formatShortDate(contributions.totals.earliestDate)}.`
                  : ''}
              </p>
            </div>
            <div className={styles.contribActionsRow}>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const types = ['TFSA', 'FHSA', 'RRSP', 'RESP'];
                  const allCollapsed = types.every((t) => collapsedContribCards[t]);
                  const next = {};
                  for (const t of types) next[t] = !allCollapsed;
                  setCollapsedContribCards(next);
                }}
              >
                {['TFSA', 'FHSA', 'RRSP', 'RESP'].every((t) => collapsedContribCards[t]) ? (
                  <>
                    <ChevronDown size={13} />
                    <span>Expand All</span>
                  </>
                ) : (
                  <>
                    <ChevronUp size={13} />
                    <span>Collapse All</span>
                  </>
                )}
              </Button>
            </div>
          </div>

          <div className={styles.contribGrid}>
            {['TFSA', 'FHSA', 'RRSP', 'RESP'].map((regType) => {
              const room = contributionRoom.find((r) => r.accountType === regType);
              const row = contributions.byType.find((c) => c.accountType === regType);
              if (!room && !row) return null;

              const pct =
                room && room.limit > 0 ? Math.min(100, (room.contributed / room.limit) * 100) : 0;
              const editing = roomEdit?.type === regType;
              const maxYrContrib = (row?.byYear || []).reduce(
                (m, y) => (y.contributions > m ? y.contributions : m),
                0
              );
              const isCardCollapsed = Boolean(collapsedContribCards[regType]);

              return (
                <Card
                  key={`contrib-card-${regType}`}
                  className={`${styles.contribCard} ${
                    isCardCollapsed ? styles.contribCardCollapsed : ''
                  }`}
                >
                  <div className={styles.contribCardTop}>
                    <Link
                      href={`/accounts/${encodeURIComponent(regType)}`}
                      className={styles.contribTypeLink}
                      title={`View all ${regType} holdings, contributions & activity`}
                    >
                      <Badge tone={room?.overContributed > 0 ? 'red' : 'emerald'}>
                        {regType}
                      </Badge>
                    </Link>
                    <div className={styles.contribCardTopRight}>
                      <span className={styles.contribAcctCount}>
                        {row ? `${row.accountCount} ${row.accountCount === 1 ? 'acct' : 'accts'}` : '0 accts'}
                        {row?.earliestDate ? ` · Since ${formatShortDate(row.earliestDate)}` : ''}
                      </span>
                      <button
                        type="button"
                        className={styles.collapseIconBtn}
                        aria-expanded={!isCardCollapsed}
                        aria-label={`${isCardCollapsed ? 'Expand' : 'Collapse'} ${regType} details`}
                        onClick={() =>
                          setCollapsedContribCards((prev) => ({
                            ...prev,
                            [regType]: !prev[regType],
                          }))
                        }
                      >
                        {isCardCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className={styles.statLabel}>Total Contributed</div>
                    <div className={`${styles.contribTotal} tabular-nums`}>
                      {maskCurrency(row?.totalContributions || 0, displayCurrency)}
                    </div>
                  </div>

                  {room && (
                    <div className={styles.contribRoomPair}>
                      <div>
                        <div className={styles.statLabel}>
                          {regType === 'RESP' ? 'Grant Target' : `${room.year} Room`}
                        </div>
                        <div className={`${styles.contribRoomTotal} tabular-nums`}>
                          {formatCurrency(room.limit, displayCurrency)}
                        </div>
                      </div>
                      <div className={styles.contribMetricRight}>
                        <div className={styles.statLabel}>
                          {regType === 'RESP' ? 'Grant Left' : `${room.year} Available`}
                        </div>
                        <div className={`${styles.contribAvail} tabular-nums`}>
                          {maskCurrency(room.remaining, displayCurrency)}
                        </div>
                      </div>
                    </div>
                  )}

                  {!isCardCollapsed && room && (
                    <div className={styles.roomBlock}>
                      <div className={styles.contribBarTrack}>
                        <div
                          className={`${styles.contribBarFill} ${
                            room.overContributed > 0 ? styles.roomBarOver : ''
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className={styles.roomUsageRow}>
                        <span className={`${styles.contribSubBrokerage} tabular-nums`}>
                          {maskCurrency(room.contributed, displayCurrency)} /{' '}
                          {maskCurrency(room.limit, displayCurrency)}{' '}
                          {room.isPersonal ? '(Yours)' : '(CRA)'}
                        </span>
                        {!editing && (
                          <span className={styles.roomInlineActions}>
                            <button
                              type="button"
                              className={styles.roomInlineBtn}
                              onClick={() => {
                                setRoomEdit({ type: room.accountType });
                                setRoomDraft(
                                  room.isPersonal && displayCurrency === 'CAD'
                                    ? String(room.limit)
                                    : ''
                                );
                              }}
                            >
                              {room.isPersonal ? 'Edit room' : 'Set CRA room'}
                            </button>
                            {room.isPersonal && (
                              <button
                                type="button"
                                className={styles.roomInlineBtn}
                                onClick={() => setRoomOverride(room.year, room.accountType, null)}
                              >
                                Reset
                              </button>
                            )}
                          </span>
                        )}
                      </div>
                      {room.lifetimeRemaining != null && (
                        <div className={`${styles.contribSubBrokerage} tabular-nums`}>
                          Lifetime left: {maskCurrency(room.lifetimeRemaining, displayCurrency)}
                        </div>
                      )}
                      {room.overContributed > 0 && (
                        <div className={styles.roomOverWarn}>
                          Over by {maskCurrency(room.overContributed, displayCurrency)} — verify with CRA
                        </div>
                      )}
                      {editing && (
                        <form
                          className={styles.renameForm}
                          onSubmit={(e) => {
                            e.preventDefault();
                            const val = Number.parseFloat(roomDraft);
                            setRoomOverride(
                              room.year,
                              room.accountType,
                              Number.isFinite(val) ? val : null
                            );
                            setRoomEdit(null);
                          }}
                        >
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            autoFocus
                            aria-label={`${room.accountType} CRA room for ${room.year}`}
                            placeholder="CAD amount"
                            className={styles.renameInput}
                            value={roomDraft}
                            onChange={(e) => setRoomDraft(e.target.value)}
                          />
                          <button type="submit" className={styles.renameSaveBtn}>
                            Save
                          </button>
                          <button
                            type="button"
                            className={styles.renameCancelBtn}
                            onClick={() => setRoomEdit(null)}
                          >
                            Cancel
                          </button>
                        </form>
                      )}
                    </div>
                  )}

                  {!isCardCollapsed && (
                    <div className={styles.contribYears}>
                      {!row || row.byYear.length === 0 ? (
                        <div className={styles.contribEmpty}>
                          {maskCurrency(0, displayCurrency)} recorded
                        </div>
                      ) : (
                        row.byYear.map((yr) => (
                          <div key={`cy-${regType}-${yr.year}`} className={styles.contribYearRow}>
                            <span className={`${styles.contribYearLabel} tabular-nums`}>
                              {yr.year}
                            </span>
                            <div className={styles.contribBarTrack}>
                              <div
                                className={styles.contribBarFill}
                                style={{
                                  width: `${
                                    maxYrContrib > 0
                                      ? Math.max(4, Math.min(100, (yr.contributions / maxYrContrib) * 100))
                                      : 0
                                  }%`,
                                }}
                              />
                            </div>
                            <span className={`${styles.contribYearVal} tabular-nums`}>
                              {maskCurrency(yr.contributions, displayCurrency)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {!isCardCollapsed &&
                    row &&
                    (row.totalWithdrawals > 0 || row.totalGrants > 0 || row.totalTransfers > 0) && (
                    <div className={styles.contribFooter}>
                      {row.totalWithdrawals > 0 && (
                        <span className="tabular-nums">
                          Withdrawals: {maskCurrency(row.totalWithdrawals, displayCurrency)} · Net:{' '}
                          {maskCurrency(row.netContributions, displayCurrency)}
                        </span>
                      )}
                      {row.totalTransfers > 0 && (
                        <span className="tabular-nums">
                          Excl. {maskCurrency(row.totalTransfers, displayCurrency)} transfers
                        </span>
                      )}
                      {row.totalGrants > 0 && (
                        <span className={`${styles.contribGrantChip} tabular-nums`}>
                          + {formatCurrency(row.totalGrants, displayCurrency)} RESP Grants
                        </span>
                      )}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
            </>
          )}

          {activeTab === 'history' && contributions.years.length > 0 && (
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
                        : `Review Transfers (${contributions.cashflowTransactions.length})`}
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
              {!contribTableCollapsed && (
              <>
              <div className={styles.contribTableWrap}>
                <table className={styles.contribTable}>
                  <thead>
                    <tr>
                      <th>Account</th>
                      {contributions.years.map((yr) => (
                        <th key={`cth-${yr}`} className={styles.numCol}>
                          {yr}
                        </th>
                      ))}
                      <th className={styles.numCol}>Total Contributed</th>
                      <th className={styles.numCol}>Net</th>
                    </tr>
                  </thead>
                  <tbody>
                    {contributions.byType.flatMap((group) => {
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
                          {contributions.years.map((yr) => {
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
                                      <span className={styles.contribSourceTag}>{tagLabel}</span>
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
                              {contributions.years.map((yr) => {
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
                            {contributions.years.map((yr) => {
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
                      {contributions.years.map((yr) => {
                        const amt = contributions.totals.byYearMap[yr]?.contributions || 0;
                        return (
                          <td key={`ctot-${yr}`} className={`${styles.numCol} tabular-nums`}>
                            {amt > 0 ? formatCurrency(amt, displayCurrency) : '—'}
                          </td>
                        );
                      })}
                      <td className={`${styles.numCol} tabular-nums`}>
                        {formatCurrency(contributions.totals.totalContributions, displayCurrency)}
                      </td>
                      <td className={`${styles.numCol} tabular-nums`}>
                        {formatCurrency(contributions.totals.netContributions, displayCurrency)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className={styles.contribNote}>
                RRSP follows the CRA contribution year (first 60 days — e.g. Jan 1 to Mar 2, 2026 — count toward the prior year). Account-to-account transfers (e.g. RRSP-to-RRSP 146(16) transfers, in-kind stock moves, and matched same-type transfers) are automatically excluded from contributions. Use &ldquo;Review Transfers&rdquo; to exclude any other internal transfer.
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
          )}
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
                : ` of ${accounts.length} total`}
            </p>
          </div>
          {accounts.length > 0 && (
            <div className={styles.filtersBar}>
              <div className={styles.filterGroup}>
                {brokerageOptions.length > 1 && (
                  <FilterPillDropdown
                    prefix="Brokerage:"
                    ariaLabel="Filter accounts by brokerage"
                    value={brokerageFilter}
                    options={[
                      { value: 'ALL', label: 'All Brokerages', count: visibleBaseAccounts.length },
                      ...brokerageOptions.map(([name, count]) => ({
                        value: name,
                        label: name,
                        count,
                      })),
                    ]}
                    onChange={setBrokerageFilter}
                    isActive={brokerageFilter !== 'ALL'}
                  />
                )}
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
                title={category}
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

                        <Link
                          href={`/accounts/${encodeURIComponent(acct.id)}`}
                          className={styles.acctStats}
                        >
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
                        </Link>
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
        onEntriesChange={setSavedEntries}
      />
    </div>
  );
}
