'use client';

import { startTransition, useMemo, useState, useSyncExternalStore, useRef } from 'react';
import { useSwipeTabs } from '@/lib/hooks/useSwipeTabs';
import { SideRailLayout } from '@/components/common/SideRail';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Check,
  ChevronDown,
  History,
  Wallet,
  ChevronRight,
  ChevronUp,
  FileText,
  Image as ImageIcon,
  Landmark,
  Link2,
  RefreshCw,
  Settings,
  Settings2,
  Unlink,
  Upload,
} from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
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
import { AccountSettingsForm } from './AccountSettingsForm';
import { PlanBalancesForm } from './PlanBalancesForm';
import { usePreferences, useBrokerageLabel } from '@/components/layout/PreferencesContext';
import {
  REGISTERED_ACCOUNT_TYPES,
  buildRegisteredContributions,
  normalizeRegisteredType,
  scopeContributionsToBrokerage,
  contributionBrokerages,
  getContributionYear,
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
import { computeEstimatedAccountReturns, convertCurrency } from '@/lib/portfolio/calculator';
import {
  cleanAccountLabel,
  formatAccountBrokerLabel,
  getAccountCategory,
  getInvestedAccountIds,
  isSavingsAccount,
} from '@/lib/portfolio/accountLabel';
import { maskAccountNumber } from '@/lib/portfolio/accountNumber';
import { formatCurrency, formatPercent, formatShortDate, formatSignedCurrency, inView } from '@/utils/format';
import { planLatestGain, statementDate } from '@/lib/portfolio/planAccounts';
import {
  buildContributionRoom,
  getRoomOverridesServerSnapshot,
  getRoomOverridesSnapshot,
  getRoomStatus,
  subscribeRoomOverrides,
} from '@/lib/portfolio/contributionLimits';
import { RoomLeft } from '@/components/common/RoomLeft';
import { Skeleton } from '@/components/common/Skeleton';
import { LoadingSpinner } from '@/components/common/PageSkeleton';
import { ContributionUploadModal } from './ContributionUploadModal';
import { useRespBeneficiary } from './RespGrant';
import { grantsByKindAndYear, respGrantForYear } from '@/lib/portfolio/respGrant';
import { isSpousalRrspItem, spousalRrspFromDrafts } from '@/lib/portfolio/spousalRrsp';
import styles from './AccountsView.module.css';

// The Tax page's drafts as this browser last saved them (they can be newer than the account's)
const TAX_DRAFTS_KEY = 'uw_tax_calculator_drafts_v1';
const readLocalTaxDrafts = () => {
  try {
    return window.localStorage.getItem(TAX_DRAFTS_KEY) || '';
  } catch {
    return '';
  }
};
const subscribeLocalTaxDrafts = (callback) => {
  window.addEventListener('storage', callback);
  return () => window.removeEventListener('storage', callback);
};
const parseDrafts = (raw) => {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

function statusTone(status) {
  if (status === 'connected') return 'emerald';
  if (status === 'needs_reauth' || status === 'error') return 'red';
  if (status === 'manual') return 'blue';
  return 'neutral';
}

const ACCOUNT_CATEGORY_ORDER = ['TFSA', 'RRSP', 'FHSA', 'RESP', 'RPP', 'Crypto', 'Cash', 'Others'];
const NO_TRANSACTIONS = [];

export function AccountsView({
  initialCraUploadOpen = false,
  onContributionsSaved,
  connections = [],
  accounts = [],
  holdings = [],
  // null while the history is still loading: returns and contributions shimmer until it is in.
  transactions: transactionsProp = [],
  contributionEntries = [],
  // The Tax page's saved drafts: its spousal RRSPs and what was paid into the spouse's
  taxDrafts = null,
  fxRate = null,
  isSample = false,
  initialTab = 'accounts',
  onConnectBrokerage,
  onSyncAll,
  onDisconnect,
  onOpenCsvModal,
}) {
  // On a phone, a swipe across the page moves between the tabs.
  const swipeTabsRef = useRef(null);
  useSwipeTabs(swipeTabsRef);
  const brokerageLabel = useBrokerageLabel();
  const { displayCurrency, hideBalances, hiddenBrokerages = [] } = usePreferences();
  const transactionsLoading = transactionsProp === null;
  const transactions = transactionsProp ?? NO_TRANSACTIONS;
  const maskCurrency = (amount, currency = displayCurrency) =>
    hideBalances ? '$••••••' : formatCurrency(amount, currency);
  // A CAD amount (the RESP grant), in US dollars with the page in USD
  const maskCad = (amount) => {
    const shown = inView(amount, 'CAD', displayCurrency, fxRate?.rate);
    return maskCurrency(shown.amount, shown.currency);
  };
  const [busyAction, setBusyAction] = useState(null);
  const [manageChoice, setManageChoice] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [brokerageFilter, setBrokerageFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  // Every account is listed, $0.00 ones too (a new link can be empty until its first sync).
  const [hideZeroBalance, setHideZeroBalance] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewTypeFilter, setReviewTypeFilter] = useState('ALL');
  const [transferOverrides, setTransferOverrides] = useState({});
  const router = useRouter();
  const [nicknameOverrides, setNicknameOverrides] = useState({});
  // A use saved here, shown before the page next loads
  const [useOverrides, setUseOverrides] = useState({});
  const [accountDetailsId, setAccountDetailsId] = useState(null);
  const [savedEntries, setSavedEntries] = useState(contributionEntries);
  const [contribModalOpen, setContribModalOpen] = useState(initialCraUploadOpen);
  // Which kind of document the window is opened for: a tax receipt, a screenshot, a CRA one
  const [contribKind, setContribKind] = useState('any');
  const openContrib = (kind) => {
    setContribKind(kind);
    setContribModalOpen(true);
  };
  const [contribTableCollapsed, setContribTableCollapsed] = useState(false);
  const [collapsedCategories, setCollapsedCategories] = useState({});
  const [activeTab, setActiveTab] = useState(() =>
    initialTab === 'history' ? 'history' : 'accounts'
  );

  const effectiveAccounts = useMemo(
    () =>
      accounts.map((saved) => {
        const acct = useOverrides[saved.id] ? { ...saved, accountUse: useOverrides[saved.id] } : saved;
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
    [accounts, nicknameOverrides, useOverrides]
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
      // A group plan's latest gain, from its value in the plan's app less what went in (not final)
      latestGain: planLatestGain(
        holdings.filter((h) => h.accountId === acct.id),
        savedEntries
      ),
      shortLabel: cleanAccountLabel(acct),
      category: getAccountCategory(acct, investedAccountIds),
    }));
  }, [effectiveAccounts, holdings, transactions, fxRate, displayCurrency, savedEntries]);
  const accountDetailsAccount =
    accountsWithReturn.find((acct) => acct.id === accountDetailsId) || null;

  const openAccountDetails = (acct) => {
    setErrorMsg('');
    setAccountDetailsId(acct.id);
  };

  const closeAccountDetails = () => {
    setAccountDetailsId(null);
    setErrorMsg('');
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
        : scopeContributionsToBrokerage(contributions, brokerageFilter, savedEntries),
    [contributions, brokerageFilter, savedEntries]
  );

  const roomOverrides = useSyncExternalStore(
    subscribeRoomOverrides,
    getRoomOverridesSnapshot,
    getRoomOverridesServerSnapshot
  );

  // A spousal RRSP uses the room of the spouse who pays into it: those in this member's name are
  // left out of their RRSP room, and what they paid into their spouse's is counted in it.
  const localTaxDrafts = useSyncExternalStore(subscribeLocalTaxDrafts, readLocalTaxDrafts, () => '');
  const spousal = useMemo(
    () =>
      spousalRrspFromDrafts({
        serverDrafts: taxDrafts,
        localDrafts: parseDrafts(localTaxDrafts),
        year: getContributionYear(new Date().toISOString().slice(0, 10), 'RRSP'),
      }),
    [taxDrafts, localTaxDrafts]
  );
  const roomContributions = useMemo(() => {
    const spousalRrsp = (item) =>
      normalizeRegisteredType(item?.accountType) === 'RRSP' && isSpousalRrspItem(item, spousal.marked);
    if (!effectiveAccounts.some(spousalRrsp) && !savedEntries.some(spousalRrsp)) return contributions;
    return buildRegisteredContributions({
      accounts: effectiveAccounts.filter((a) => !spousalRrsp(a)),
      transactions,
      manualEntries: savedEntries.filter((e) => !spousalRrsp(e)),
      fxRate,
      targetCurrency: displayCurrency,
      excludedTransactionIds: excludedTransferIds,
      excludedOverrides: transferOverrides,
    });
  }, [contributions, spousal, effectiveAccounts, transactions, savedEntries, fxRate, displayCurrency, excludedTransferIds, transferOverrides]);

  const contributionRoom = useMemo(
    () =>
      buildContributionRoom({
        contributions: roomContributions,
        overrides: roomOverrides,
        fxRate,
        targetCurrency: displayCurrency,
        rrspPaidForSpouse: spousal.paidForSpouse,
      }),
    [roomContributions, roomOverrides, fxRate, displayCurrency, spousal]
  );
  // This year's deposits into spousal RRSPs in this member's name, left out of their room
  const rrspYear = String(contributionRoom.find((r) => r.accountType === 'RRSP')?.year);
  const rrspIn = (summary) =>
    Number(summary.byType.find((g) => g.accountType === 'RRSP')?.byYearMap?.[rrspYear]?.contributions || 0);
  const spousalLeftOut = Math.max(0, rrspIn(contributions) - rrspIn(roomContributions));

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

  // Brokers named only by tax receipts (a group plan such as Manulife's): no account here yet
  const receiptBrokerages = useMemo(() => {
    const known = new Set(
      [...visibleBaseAccounts.map((acct) => acct.brokerageName || 'Other'), ...hiddenBrokerages].map(
        (name) => name.toLowerCase()
      )
    );
    return contributionBrokerages(savedEntries).filter((name) => !known.has(name.toLowerCase()));
  }, [savedEntries, visibleBaseAccounts, hiddenBrokerages]);

  const brokerageNames = useMemo(
    () =>
      [
        ...new Set([
          ...visibleBaseAccounts.map((acct) => acct.brokerageName || 'Other'),
          ...receiptBrokerages,
        ]),
      ].sort(compareBrokerages),
    [visibleBaseAccounts, receiptBrokerages]
  );
  const receiptsOnly = receiptBrokerages.includes(brokerageFilter);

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

  // The value of the accounts shown, in the display currency, and on All each brokerage's share,
  // in the tabs' order; null if a rate is missing
  const shownValues = useMemo(() => {
    let total = 0;
    const byBrokerage = new Map();
    for (const acct of filteredAccounts) {
      const value = convertCurrency(Number(acct.totalBalance) || 0, acct.currency || 'CAD', displayCurrency, fxRate?.rate || null);
      if (value === null) return null;
      total += value;
      const name = acct.brokerageName || 'Other';
      byBrokerage.set(name, (byBrokerage.get(name) || 0) + value);
    }
    if (filteredAccounts.length === 0) return null;
    // A brokerage worth nothing (an empty account) isn't listed
    const brokerages = [...byBrokerage.entries()]
      .filter(([, value]) => Math.abs(value) >= 0.005)
      .sort(([a], [b]) => compareBrokerages(a, b))
      .map(([name, value]) => ({ name, value }));
    return { total, brokerages };
  }, [filteredAccounts, displayCurrency, fxRate]);
  const shownTotalValue = shownValues?.total ?? null;

  // The RESP grant with carry-forward, as on the RESP page: when there is one RESP account and its
  // child's year of birth is saved
  const respAccounts = (effectiveAccounts || []).filter((a) => normalizeRegisteredType(a.accountType) === 'RESP');
  const respBeneficiary = useRespBeneficiary(respAccounts.length === 1 ? respAccounts[0].id : null);
  const respGrantFor = (row, year) => {
    const beneficiary = respBeneficiary.beneficiary;
    if (!beneficiary || !row) return null;
    const grants = (row.transactions || []).filter((item) => item.kind === 'grant');
    const kindsByYear = grants.length ? grantsByKindAndYear(grants, beneficiary.grantKinds || {}) : null;
    const grant = respGrantForYear({ ...beneficiary, year, byYear: row.byYear || [], kindsByYear });
    return grant && !grant.ended ? grant : null;
  };

  const renderContributionSummary = (accountType) => {
    if (brokerageFilter !== 'ALL') return null;
    if (transactionsLoading) return <LoadingSpinner />;

    const row = contributions.byType.find((item) => item.accountType === accountType);
    const room = contributionRoom.find((item) => item.accountType === accountType);
    if (!row && !room) return null;
    const respGrant = accountType === 'RESP' ? respGrantFor(row, room?.year || new Date().getFullYear()) : null;
    if (respGrant) {
      const earned = respGrant.received + respGrant.pending;
      return (
        <div className={styles.groupContributionSummary} aria-label="RESP contribution summary">
          <div className={styles.groupContributionMetrics}>
            <div>
              <span className={styles.statLabel}>Total contributed</span>
              <strong className={`${styles.groupContributionTotal} tabular-nums`}>
                {maskCurrency(row?.totalContributions || 0, displayCurrency)}
              </strong>
            </div>
            <div>
              <span className={styles.statLabel}>Grants received</span>
              <strong className={`${styles.groupContributionValue} tabular-nums`}>
                {maskCurrency(row?.totalGrants || 0, displayCurrency)}
              </strong>
            </div>
            <div>
              <span className={styles.statLabel}>{respGrant.year} grant limit</span>
              <strong className={`${styles.groupContributionValue} tabular-nums`}>
                {maskCad(respGrant.available)}
              </strong>
            </div>
            <div>
              <span className={styles.statLabel}>Grant left</span>
              <strong
                className={`${styles.groupContributionValue} ${styles.roomValue} tabular-nums`}
                data-status={respGrant.left > 0 ? 'ok' : undefined}
              >
                {maskCad(respGrant.left)}
              </strong>
            </div>
          </div>
          <div className={styles.groupContributionRoom}>
            <div className={styles.contribBarTrack}>
              <div
                className={styles.contribBarFill}
                style={{ width: `${respGrant.available > 0 ? Math.min(100, (earned / respGrant.available) * 100) : 0}%` }}
              />
            </div>
            <div className={styles.groupContributionMeta}>
              <span className={`${styles.contribSubBrokerage} tabular-nums`}>
                {maskCad(earned)} of {maskCad(respGrant.available)} grant
                {respGrant.pending > 0 ? ` (${maskCad(respGrant.pending)} on the way)` : ''}
              </span>
            </div>
            <span className={styles.contribSubBrokerage}>
              {respGrant.left > 0
                ? `Put in ${maskCad(respGrant.contributionLeft)} more by December 31 to get the ${maskCad(respGrant.left)} left. Unused grant from earlier years is included.`
                : `All of the ${respGrant.year} grant is earned.`}
            </span>
            {room?.lifetimeRemaining != null && (
              <span className={styles.contribSubBrokerage}>
                Lifetime contributions left: {maskCurrency(room.lifetimeRemaining, displayCurrency)}
              </span>
            )}
          </div>
        </div>
      );
    }

    const pct =
      room && room.limit > 0 ? Math.min(100, (room.contributed / room.limit) * 100) : 0;

    return (
      <div className={styles.groupContributionSummary} aria-label={`${accountType} contribution summary`}>
        <div
          className={`${styles.groupContributionMetrics} ${
            room?.previousYearClosing != null ? styles.groupContributionMetricsFour : ''
          }`}
        >
          <div>
            <span className={styles.statLabel}>Total contributed</span>
            <strong className={`${styles.groupContributionTotal} tabular-nums`}>
              {maskCurrency(row?.totalContributions || 0, displayCurrency)}
            </strong>
          </div>
          {accountType === 'RESP' && (
            <div>
              <span className={styles.statLabel}>Grants received</span>
              <strong className={`${styles.groupContributionValue} tabular-nums`}>
                {maskCurrency(row?.totalGrants || 0, displayCurrency)}
              </strong>
            </div>
          )}
          {room && (
            <>
              {room.previousYearClosing != null && (
                <div>
                  <span className={styles.statLabel}>{room.year - 1} closing room</span>
                  <strong className={`${styles.groupContributionValue} tabular-nums`}>
                    {maskCurrency(room.previousYearClosing, displayCurrency)}
                  </strong>
                </div>
              )}
              {room.previousYearClosing != null && (
                <div>
                  <span className={styles.statLabel}>{room.year - 1} withdrawals</span>
                  <strong className={`${styles.groupContributionValue} tabular-nums`}>
                    {maskCurrency(room.withdrawalsBack, displayCurrency)}
                  </strong>
                </div>
              )}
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
                  onClick={() => openContrib('any')}
                >
                  Add contribution document
                </button>
              )}
            </div>
            {!room.isPersonal && accountType !== 'RESP' && (
              <span className={styles.contribSubBrokerage}>{room.note}</span>
            )}
            {accountType === 'RRSP' && room.paidForSpouse > 0 && (
              <span className={styles.contribSubBrokerage}>
                Includes the {maskCurrency(room.paidForSpouse, displayCurrency)} you paid into your spouse&apos;s spousal
                RRSP, from the Tax page: it uses your room.
              </span>
            )}
            {accountType === 'RRSP' && spousalLeftOut >= 0.01 && (
              <span className={styles.contribSubBrokerage}>
                Leaves out the {maskCurrency(spousalLeftOut, displayCurrency)} paid into your spousal RRSP: it uses the
                room of your spouse, who pays into it.
              </span>
            )}
            {room.lifetimeRemaining != null && (
              <span className={styles.contribSubBrokerage}>
                Lifetime left: {maskCurrency(room.lifetimeRemaining, displayCurrency)}
              </span>
            )}
            {accountType === 'RESP' && getRoomStatus(room) === 'full' && (
              <div className={styles.roomOverWarn}>
                Enough put in for the {room.year} grant of $500. Grant left unused from earlier years can add up to
                $500 more: choose the child&apos;s year of birth on the RESP page to see it.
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

  // Accounts and Contribution history: tabs, or the side menu on a laptop
  const viewItems = [
    ['accounts', 'Accounts', shownAccounts.length, Wallet, '/accounts'],
    ...(contributions.years.length > 0
      ? [['history', 'Contributions', `${shownContributions.years.length} yrs`, History, '/accounts?tab=history']]
      : []),
  ];

  return (
    <SideRailLayout
      label="Accounts views"
      groups={[
        {
          items: viewItems.map(([value, label, count, icon, href]) => ({
            id: value,
            label,
            count,
            icon,
            href,
            active: activeTab === value,
            onSelect: () => setActiveTab(value),
          })),
        },
      ]}
    >
    <div className={styles.page}>
      <div className={styles.topRow}>
        <PageHeader title="Accounts" isSample={isSample}>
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
                label: 'Upload a tax receipt',
                detail: 'RRSP, spousal RRSP or FHSA receipt from your brokerage or plan (PDF)',
                icon: FileText,
                onSelect: () => openContrib('receipt'),
              },
              {
                label: 'Add a contribution screenshot',
                detail: 'Contributions without a receipt yet (PNG or JPEG), not verified until it comes',
                icon: ImageIcon,
                onSelect: () => openContrib('screenshot'),
              },
              {
                label: 'Upload a CRA document',
                detail: 'Notice of Assessment, or a TFSA or RRSP summary from CRA My Account (PDF)',
                icon: Landmark,
                onSelect: () => openContrib('cra'),
              },
            ].filter(Boolean)}
          />
        </PageHeader>

        {connections.length === 0 ? (
          <p className={styles.subtitle}>
            Read-only SnapTrade connections for Wealthsimple & Questrade, plus CSV/manual accounts.
          </p>
        ) : (
          <div className={styles.connLine}>
            {sortedConnections.map((conn) => (
              <span key={conn.id} className={styles.connStatus}>
                <span
                  className={styles.connDot}
                  data-tone={isWaitingForAccounts(conn) ? 'amber' : statusTone(conn.connectionStatus)}
                  aria-hidden="true"
                />
                <strong>{brokerageLabel(conn.brokerageName)}</strong>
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
                      {(brokerageLabel(conn.brokerageName) || 'B').charAt(0).toUpperCase()}
                    </span>
                    <div className={styles.connTitleWrap}>
                      <div className={styles.connTitleLine}>
                        <h2 className={styles.connNameCompact}>{brokerageLabel(conn.brokerageName)}</h2>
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
                          aria-label={`Disconnect ${brokerageLabel(conn.brokerageName)}`}
                          title={`Disconnect ${brokerageLabel(conn.brokerageName)}`}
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

      <BrokerageTabs
        brokerages={brokerageNames}
        value={brokerageFilter}
        onChange={handleBrokerageChange}
      />

      {errorMsg && <div className={styles.errorBanner}>{errorMsg}</div>}

      {transactionsLoading ? (
        <LoadingSpinner />
      ) : (
        <RoomLeft
          room={contributionRoom}
          accounts={accounts}
          onAddDocument={() => openContrib('any')}
        />
      )}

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
                      Connect brokerage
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

      <div className={styles.viewTabs} ref={swipeTabsRef} role="tablist" aria-label="Accounts views">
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
            Contribution history ({shownContributions.years.length} yrs)
          </button>
        )}
      </div>

      {activeTab === 'history' && transactionsLoading && <LoadingSpinner />}

      {activeTab === 'history' && contributions.years.length > 0 && (
        <section aria-label="Registered account contributions" className={styles.contribSection}>
            <Card
              title="Contributions by year and account"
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
                        ? 'Hide details'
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
                      <th className={styles.numCol}>Total contributed</th>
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
                                ({brokerageLabel(group.accounts[0].brokerageName)})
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
                                  {brokerageLabel(acct.brokerageName)} · {acct.accountName}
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

                      // Entries not counted in one of the accounts (a CRA total, one typed in)
                      const unassigned = (group.manualEntries || []).filter((e) => !e.accountId);
                      if (unassigned.length > 0 && group.accounts.length >= 1) {
                        const manualTotal = unassigned.reduce((s, e) => s + e.amount, 0);
                        rows.push(
                          <tr key={`ctsm-${group.accountType}`} className={styles.contribSubRow}>
                            <td>
                              <span className={styles.contribSubBrokerage}>
                                CRA / Manual Adjustments ({unassigned.length})
                              </span>
                            </td>
                            {shownContributions.years.map((yr) => {
                              const bucket = group.byYearMap[yr];
                              const amt =
                                (bucket?.manualContributions || 0) - (bucket?.assignedManual || 0);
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
                      <td>Total registered</td>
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
                                  <strong>{item.accountType}</strong> · {brokerageLabel(item.brokerageName)}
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
            <h2 className={styles.sectionHeading}>Investment accounts</h2>
            {shownTotalValue !== null && (
              <p className={styles.totalValue}>
                <span>Total value</span>
                <strong className="tabular-nums">{maskCurrency(shownTotalValue, displayCurrency)}</strong>
              </p>
            )}
            {brokerageFilter === 'ALL' && shownValues?.brokerages.length > 1 && (
              <ul className={styles.brokerageTotals} aria-label="Total value by brokerage">
                {shownValues.brokerages.map(({ name, value }) => (
                  <li key={name}>
                    <button
                      type="button"
                      onClick={() => handleBrokerageChange(name)}
                      aria-label={`${brokerageLabel(name)}: ${maskCurrency(value, displayCurrency)}, show its accounts`}
                    >
                      <span>{brokerageLabel(name)}</span>
                      <strong className="tabular-nums">{maskCurrency(value, displayCurrency)}</strong>
                    </button>
                  </li>
                ))}
              </ul>
            )}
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
                      { value: 'ALL', label: 'All types' },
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
            {receiptsOnly ? (
              <PlanBalancesForm brokerage={brokerageFilter} />
            ) : (
              <EmptyState
                title="No investment accounts"
                description="Accounts appear automatically after syncing SnapTrade or importing a CSV."
              />
            )}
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
                              {/* Keeps the button on the line of the last word. */}
                              {'\u00A0'}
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
                              {formatAccountBrokerLabel(acct, brokerageLabel)}
                            </div>
                          </div>
                        </div>

                        <div className={styles.acctStats}>
                          <span className={`${styles.acctBalance} tabular-nums`}>
                            {maskCurrency(acct.totalBalance, acct.currency)}
                          </span>
                          {transactionsLoading && !hideBalances && <Skeleton width={96} />}
                          {!transactionsLoading && acct.returnPct !== null && !hideBalances && (
                            <span
                              className={`${
                                acct.returnPct >= 0
                                  ? styles.acctReturnPos
                                  : styles.acctReturnNeg
                              } tabular-nums`}
                            
                              title={acct.returnTitle || undefined}
                            >
                              {acct.returnText || (
                                <>
                                  {acct.returnPct >= 0 ? '+ ' : '- '}
                                  {Math.abs(acct.returnPct).toFixed(2)}% all time
                                  {acct.returnApproximate ? ' (approx.)' : ''}
                                </>
                              )}
                            </span>
                          )}
                          {!transactionsLoading && acct.latestGain && !hideBalances && (
                            <span
                              className={`${
                                acct.latestGain.gain >= 0 ? styles.acctReturnPos : styles.acctReturnNeg
                              } tabular-nums`}
                              title="Value from the plan's app less what went in, from your receipts and screenshots. Not final until the next statement."
                            >
                              Latest {formatSignedCurrency(acct.latestGain.gain, 'CAD')} (
                              {formatPercent(acct.latestGain.pct, { signed: true, decimals: 1 })}) ·{' '}
                              {statementDate(acct.latestGain.asOf)}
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
            <AccountSettingsForm
              key={accountDetailsAccount.id}
              account={accountDetailsAccount}
              name={accountDetailsAccount.nickname || accountDetailsAccount.shortLabel}
              investedAccountIds={getInvestedAccountIds(holdings)}
              isSample={isSample}
              onSampleRename={(nickname) =>
                setNicknameOverrides((prev) => ({ ...prev, [accountDetailsAccount.id]: nickname }))
              }
              onSaved={({ nickname, use }) => {
                const id = accountDetailsAccount.id;
                if (nickname !== undefined) setNicknameOverrides((prev) => ({ ...prev, [id]: nickname }));
                if (use !== undefined) setUseOverrides((prev) => ({ ...prev, [id]: use }));
              }}
            />

            <dl className={styles.accountDetailsGrid}>
              <div>
                <dt>Account</dt>
                <dd>{accountDetailsAccount.shortLabel}</dd>
              </div>
              <div>
                <dt>Broker</dt>
                <dd>{brokerageLabel(accountDetailsAccount.brokerageName) || '—'}</dd>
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
                <dt>
                  {isSavingsAccount(accountDetailsAccount, getInvestedAccountIds(holdings))
                    ? 'Cash balance'
                    : 'Available to trade'}
                </dt>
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
        kind={contribKind}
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
    </SideRailLayout>
  );
}
