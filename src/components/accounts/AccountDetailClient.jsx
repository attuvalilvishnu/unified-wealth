'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Eye, EyeOff, Pencil } from 'lucide-react';
import { AllocationDonutChart } from '@/components/charts/AllocationDonutChart';
import { PerformanceAreaChart } from '@/components/charts/PerformanceAreaChart';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { buildPortfolioSummary, convertCurrency } from '@/lib/portfolio/calculator';
import {
  buildContributionRoom,
  getRoomOverridesServerSnapshot,
  getRoomOverridesSnapshot,
  subscribeRoomOverrides,
} from '@/lib/portfolio/contributionLimits';
import {
  buildRegisteredContributions,
  getExcludedTransferIdsServerSnapshot,
  getExcludedTransferIdsSnapshot,
  normalizeRegisteredType,
  REGISTERED_ACCOUNT_TYPES,
  subscribeExcludedTransferIds,
  toggleExcludedTransferId,
} from '@/lib/portfolio/contributions';
import { computePortfolioSectorBreakdown } from '@/lib/portfolio/sectorBreakdown';
import {
  detectRecurringPurchases,
  evaluateRecurringFunding,
} from '@/lib/portfolio/recurringPurchases';
import {
  formatCurrency,
  formatPercent,
  formatQuantity,
  formatShortDate,
  formatSignedCurrency,
  formatSymbol,
} from '@/utils/format';
import styles from './AccountDetailClient.module.css';

const ACTIVITY_FILTER_LABELS = {
  ALL: 'All',
  BUY: 'Buys',
  SELL: 'Sells',
  DIVIDEND: 'Dividends',
  CONTRIBUTION: 'Contributions',
  WITHDRAWAL: 'Withdrawals',
  TRANSFER: 'Transfers',
  OTHER: 'Other',
};

function classifyActivityFilter(tx) {
  const t = String(tx?.transactionType || '').trim().toUpperCase();
  if (t === 'BUY' || t === 'PURCHASE') return 'BUY';
  if (t === 'SELL') return 'SELL';
  if (t === 'DIVIDEND' || t === 'REI' || t === 'INTEREST' || t === 'DISTRIBUTION') {
    return 'DIVIDEND';
  }
  if (
    t === 'CONTRIBUTION' ||
    t === 'DEPOSIT' ||
    t === 'INTERNAL_CASH_TRANSFER_IN' ||
    t === 'RESP_GRANT' ||
    t === 'GRANT' ||
    t === 'CESG'
  ) {
    return 'CONTRIBUTION';
  }
  if (t === 'WITHDRAWAL' || t === 'INTERNAL_CASH_TRANSFER_OUT') {
    return 'WITHDRAWAL';
  }
  if (t.includes('TRANSFER') || t === 'FXT') {
    return 'TRANSFER';
  }
  return 'OTHER';
}

function cleanAccountTitle(acct) {
  if (acct?.nickname && String(acct.nickname).trim()) {
    return String(acct.nickname).trim();
  }
  const rawType = String(acct?.accountType || '').trim();
  const upper = rawType.toUpperCase();
  if (upper === 'TFSA' || upper === 'RRSP' || upper === 'FHSA' || upper === 'RESP') {
    return upper;
  }
  if (upper === 'PERSONAL') return 'Personal';
  if (upper === 'MSB') return 'Cash & Save';
  if (upper === 'CRYPTO') return 'Crypto';
  const stripped = String(acct?.accountName || '')
    .replace(/^Wealthsimple\s+Trade\s+/i, '')
    .replace(/^Individual\s+/i, '')
    .trim();
  return stripped || rawType || 'Investment Account';
}

function buildScopedSnapshots({ currentTotalCad, transactions = [], fxRateValue = 1.4 }) {
  const rate = fxRateValue && fxRateValue > 0 ? fxRateValue : 1.4;
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayRow = {
    id: 'scoped-today',
    snapshotDate: todayStr,
    totalValueCad: Number((currentTotalCad || 0).toFixed(2)),
    totalValueUsd: Number(((currentTotalCad || 0) / rate).toFixed(2)),
    totalInvestedCad: null,
    totalCashCad: null,
    netDepositsCad: null,
    fxRateUsed: rate,
    snapshotSource: 'scoped',
  };

  const sorted = [...transactions]
    .filter((t) => t.transactionDate)
    .sort((a, b) => String(a.transactionDate).localeCompare(String(b.transactionDate)));

  if (sorted.length === 0 || (currentTotalCad || 0) <= 0) {
    return [];
  }

  const earliestStr = String(sorted[0].transactionDate).slice(0, 10);
  if (earliestStr >= todayStr) return [];

  const sampleDates = [];
  const cursor = new Date(`${earliestStr}T00:00:00Z`);
  const end = new Date(`${todayStr}T00:00:00Z`);
  while (cursor < end) {
    sampleDates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 7);
  }
  if (sampleDates.length === 0) return [];

  let txIdx = 0;
  let cumNet = 0;
  let cumInvested = 0;
  const points = [];

  for (const dateStr of sampleDates) {
    while (txIdx < sorted.length && String(sorted[txIdx].transactionDate).slice(0, 10) <= dateStr) {
      const tx = sorted[txIdx];
      const type = String(tx.transactionType || '').toUpperCase();
      const amtCad =
        convertCurrency(Math.abs(Number(tx.totalAmount || 0)), tx.currency || 'CAD', 'CAD', rate) ||
        0;

      if (
        type === 'DEPOSIT' ||
        type === 'CONTRIBUTION' ||
        type === 'TRANSFER_IN' ||
        type === 'INTERNAL_CASH_TRANSFER_IN' ||
        type === 'RESP_GRANT' ||
        type === 'DIVIDEND' ||
        type === 'INTEREST'
      ) {
        cumNet += amtCad;
      } else if (
        type === 'WITHDRAWAL' ||
        type === 'TRANSFER_OUT' ||
        type === 'INTERNAL_CASH_TRANSFER_OUT'
      ) {
        cumNet = Math.max(0, cumNet - amtCad);
      } else if (type === 'BUY' || type === 'REI') {
        cumInvested += amtCad;
      } else if (type === 'SELL') {
        cumInvested = Math.max(0, cumInvested - amtCad);
      }
      txIdx += 1;
    }

    points.push({
      dateStr,
      base: cumNet > 0 ? cumNet : cumInvested,
    });
  }

  const maxBase = Math.max(...points.map((p) => p.base), 1);
  const series = points.map((pt, idx) => {
    const ratio = maxBase > 0 ? Math.min(1.15, Math.max(0.08, pt.base / maxBase)) : (idx + 1) / points.length;
    const estCad = Math.max(0, currentTotalCad * ratio);
    return {
      id: `scoped-${pt.dateStr}`,
      snapshotDate: pt.dateStr,
      totalValueCad: Number(estCad.toFixed(2)),
      totalValueUsd: Number((estCad / rate).toFixed(2)),
      totalInvestedCad: null,
      totalCashCad: null,
      netDepositsCad: null,
      fxRateUsed: rate,
      snapshotSource: 'scoped',
    };
  });

  series.push(todayRow);
  return series;
}

export function AccountDetailClient({
  accountId,
  accounts = [],
  holdings = [],
  transactions = [],
  contributionEntries = [],
  fxRate,
  isSample = false,
}) {
  const { displayCurrency, setDisplayCurrency } = usePreferences();
  const [hideBalances, setHideBalances] = useState(false);
  const [brokerFilter, setBrokerFilter] = useState('ALL');
  const [activityFilter, setActivityFilter] = useState('ALL');
  const [showAllActivity, setShowAllActivity] = useState(false);

  const isCashView = accountId === 'cash';
  const typeViewMatch =
    !isCashView && REGISTERED_ACCOUNT_TYPES.includes(String(accountId || '').toUpperCase())
      ? String(accountId).toUpperCase()
      : null;
  const isTypeView = Boolean(typeViewMatch);

  const targetAccount = useMemo(
    () => (isCashView || isTypeView ? null : accounts.find((a) => a.id === accountId) || null),
    [accounts, accountId, isCashView, isTypeView]
  );

  const aggregateAccounts = useMemo(() => {
    if (isCashView) {
      return accounts.filter((a) => Number(a.cashBalance || 0) > 0);
    }
    if (isTypeView) {
      return accounts.filter((a) => normalizeRegisteredType(a.accountType) === typeViewMatch);
    }
    return [];
  }, [accounts, isCashView, isTypeView, typeViewMatch]);

  const brokerOptions = useMemo(() => {
    const source = isCashView ? accounts : aggregateAccounts;
    return Array.from(new Set(source.map((a) => a.brokerageName).filter(Boolean))).sort();
  }, [isCashView, accounts, aggregateAccounts]);

  const scopedAccounts = useMemo(() => {
    if (isCashView || isTypeView) {
      return brokerFilter === 'ALL'
        ? aggregateAccounts
        : aggregateAccounts.filter((a) => a.brokerageName === brokerFilter);
    }
    return targetAccount ? [targetAccount] : [];
  }, [isCashView, isTypeView, aggregateAccounts, brokerFilter, targetAccount]);

  const scopedHoldings = useMemo(() => {
    if (isCashView) {
      return holdings.filter(
        (h) =>
          String(h.assetType || '').toUpperCase() === 'CASH' &&
          (brokerFilter === 'ALL' || h.brokerageName === brokerFilter)
      );
    }
    if (isTypeView) {
      const ids = new Set(scopedAccounts.map((a) => a.id));
      return holdings.filter((h) => ids.has(h.accountId));
    }
    if (!targetAccount) return [];
    return holdings.filter((h) => h.accountId === targetAccount.id);
  }, [holdings, isCashView, isTypeView, brokerFilter, scopedAccounts, targetAccount]);

  const scopedTransactions = useMemo(() => {
    if (isCashView) {
      return transactions.filter((tx) => {
        if (brokerFilter !== 'ALL' && tx.brokerageName !== brokerFilter) return false;
        const t = String(tx.transactionType || '').toUpperCase();
        return (
          t === 'DEPOSIT' ||
          t === 'CONTRIBUTION' ||
          t === 'WITHDRAWAL' ||
          t === 'DIVIDEND' ||
          t === 'INTEREST' ||
          t.includes('CASH') ||
          t.includes('TRANSFER')
        );
      });
    }
    if (isTypeView) {
      const ids = new Set(scopedAccounts.map((a) => a.id));
      return transactions.filter((tx) => ids.has(tx.accountId));
    }
    if (!targetAccount) return [];
    return transactions.filter((tx) => tx.accountId === targetAccount.id);
  }, [transactions, isCashView, isTypeView, brokerFilter, scopedAccounts, targetAccount]);

  const summary = useMemo(
    () =>
      buildPortfolioSummary({
        holdings: scopedHoldings,
        accounts: scopedAccounts,
        fxRate,
        displayCurrency,
      }),
    [scopedHoldings, scopedAccounts, fxRate, displayCurrency]
  );

  const [showPausedRecurring, setShowPausedRecurring] = useState(false);
  const [accountsSectionCollapsed, setAccountsSectionCollapsed] = useState(false);
  const [collapsedRecurringAccounts, setCollapsedRecurringAccounts] = useState({});
  const [holdingsCollapsed, setHoldingsCollapsed] = useState(false);
  const [activityCollapsed, setActivityCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState('overview');

  const recurringByAccount = useMemo(() => {
    if (isCashView) {
      return { groups: [], activeCount: 0, totalCount: 0, fundingByItemId: new Map() };
    }
    const detected = detectRecurringPurchases(scopedTransactions);
    const funding = evaluateRecurringFunding({
      items: detected.allItems,
      accounts: scopedAccounts,
      transactions: scopedTransactions,
      fxRate,
    });
    const accountById = new Map(scopedAccounts.map((a) => [a.id, a]));
    const map = new Map();

    for (const item of detected.allItems || []) {
      const acct = accountById.get(item.accountId);
      const groupKey = item.accountId || `${item.brokerageName}::${item.accountName}`;
      if (!map.has(groupKey)) {
        map.set(groupKey, {
          accountId: acct?.id || null,
          accountName: acct ? cleanAccountTitle(acct) : item.accountName,
          brokerageName: acct?.brokerageName || item.brokerageName,
          funding: item.accountId ? funding.byAccountId.get(item.accountId) || null : null,
          items: [],
          activeCount: 0,
          monthlyTotalsByCurrency: {},
        });
      }
      const g = map.get(groupKey);
      g.items.push(item);
      if (item.isActive) {
        g.activeCount += 1;
        g.monthlyTotalsByCurrency[item.currency] =
          (g.monthlyTotalsByCurrency[item.currency] || 0) + item.estimatedMonthly;
      }
    }

    const groups = Array.from(map.values()).sort(
      (a, b) =>
        b.activeCount - a.activeCount ||
        a.brokerageName.localeCompare(b.brokerageName) ||
        a.accountName.localeCompare(b.accountName)
    );
    const totalMonthlyByCurrency = {};
    for (const g of groups) {
      for (const [ccy, amt] of Object.entries(g.monthlyTotalsByCurrency)) {
        totalMonthlyByCurrency[ccy] = (totalMonthlyByCurrency[ccy] || 0) + amt;
      }
    }
    return {
      groups,
      activeCount: detected.activeCount,
      totalCount: detected.totalCount,
      totalMonthlyByCurrency,
      fundingByItemId: funding.byItemId,
    };
  }, [isCashView, scopedTransactions, scopedAccounts, fxRate]);

  const sectorAllocation = useMemo(
    () => (isCashView ? [] : computePortfolioSectorBreakdown(summary.holdings)),
    [isCashView, summary.holdings]
  );

  // Account total value: for a specific account, prefer account.totalBalance if holdings+cash is 0
  const heroTotalDisplay = useMemo(() => {
    if (isCashView) {
      return summary.totals.totalCashDisplay ?? 0;
    }
    if (isTypeView) {
      const computed = summary.totals.totalPortfolioDisplay ?? 0;
      const acctSum = scopedAccounts.reduce(
        (sum, acct) =>
          sum +
          (convertCurrency(
            Number(acct.totalBalance || 0),
            acct.currency || 'CAD',
            displayCurrency,
            fxRate?.rate || null
          ) ?? 0),
        0
      );
      return Math.max(computed, acctSum);
    }
    if (!targetAccount) return 0;
    const computed = summary.totals.totalPortfolioDisplay;
    const acctConverted = convertCurrency(
      Number(targetAccount.totalBalance || 0),
      targetAccount.currency || 'CAD',
      displayCurrency,
      fxRate?.rate || null
    );
    if (computed !== null && computed > 0) {
      return acctConverted !== null ? Math.max(computed, acctConverted) : computed;
    }
    return acctConverted ?? Number(targetAccount.totalBalance || 0);
  }, [isCashView, isTypeView, scopedAccounts, summary.totals, targetAccount, displayCurrency, fxRate]);

  const heroTotalCad = useMemo(() => {
    if (isCashView) return summary.totals.totalCashCad ?? 0;
    if (isTypeView) {
      const computedCad = summary.totals.totalPortfolioCad ?? 0;
      const acctCad = scopedAccounts.reduce(
        (sum, acct) =>
          sum +
          (convertCurrency(
            Number(acct.totalBalance || 0),
            acct.currency || 'CAD',
            'CAD',
            fxRate?.rate || null
          ) ?? 0),
        0
      );
      return Math.max(computedCad, acctCad);
    }
    if (!targetAccount) return 0;
    const computedCad = summary.totals.totalPortfolioCad ?? 0;
    const acctCad =
      convertCurrency(
        Number(targetAccount.totalBalance || 0),
        targetAccount.currency || 'CAD',
        'CAD',
        fxRate?.rate || null
      ) ?? 0;
    return Math.max(computedCad, acctCad);
  }, [isCashView, isTypeView, scopedAccounts, summary.totals, targetAccount, fxRate]);

  const scopedSnapshots = useMemo(
    () =>
      buildScopedSnapshots({
        currentTotalCad: heroTotalCad,
        transactions: scopedTransactions,
        fxRateValue: fxRate?.rate || 1.4,
      }),
    [heroTotalCad, scopedTransactions, fxRate]
  );

  const allocationBySymbol = useMemo(() => {
    if (isCashView) {
      const cashMap = new Map();
      for (const acct of scopedAccounts) {
        const val =
          convertCurrency(
            Number(acct.cashBalance || 0),
            acct.currency || 'CAD',
            displayCurrency,
            fxRate?.rate || null
          ) ?? 0;
        if (val > 0) {
          const label = `${cleanAccountTitle(acct)} (${acct.brokerageName})`;
          cashMap.set(label, (cashMap.get(label) || 0) + val);
        }
      }
      return Array.from(cashMap.entries())
        .map(([label, value]) => ({ label, value }))
        .sort((a, b) => b.value - a.value);
    }

    const buckets = new Map();
    for (const h of summary.holdings) {
      const sym = formatSymbol(h.ticker);
      const val = Number(h.marketValueDisplay || 0);
      if (val > 0) {
        buckets.set(sym, (buckets.get(sym) || 0) + val);
      }
    }
    const cashVal = Number(summary.totals.totalCashDisplay || 0);
    if (cashVal > 0) {
      buckets.set('Cash', (buckets.get('Cash') || 0) + cashVal);
    }
    return Array.from(buckets.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);
  }, [isCashView, scopedAccounts, summary.holdings, summary.totals.totalCashDisplay, displayCurrency, fxRate]);

  const cashByBrokerage = useMemo(() => {
    if (!isCashView) return summary.allocations.byBrokerage;
    const map = new Map();
    for (const acct of scopedAccounts) {
      const val =
        convertCurrency(
          Number(acct.cashBalance || 0),
          acct.currency || 'CAD',
          displayCurrency,
          fxRate?.rate || null
        ) ?? 0;
      if (val > 0) {
        map.set(acct.brokerageName, (map.get(acct.brokerageName) || 0) + val);
      }
    }
    return Array.from(map.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);
  }, [isCashView, scopedAccounts, summary.allocations.byBrokerage, displayCurrency, fxRate]);

  const cashByCurrency = useMemo(() => {
    if (!isCashView) return summary.allocations.byCurrency;
    const map = new Map();
    for (const acct of scopedAccounts) {
      const curr = acct.currency || 'CAD';
      const val =
        convertCurrency(
          Number(acct.cashBalance || 0),
          curr,
          displayCurrency,
          fxRate?.rate || null
        ) ?? 0;
      if (val > 0) {
        map.set(curr, (map.get(curr) || 0) + val);
      }
    }
    return Array.from(map.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);
  }, [isCashView, scopedAccounts, summary.allocations.byCurrency, displayCurrency, fxRate]);

  const [reviewOpen, setReviewOpen] = useState(false);
  const [transferOverrides, setTransferOverrides] = useState({});
  const [transferError, setTransferError] = useState('');
  const [nicknameOverride, setNicknameOverride] = useState(undefined);
  const [editingNickname, setEditingNickname] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState('');
  const [savingNickname, setSavingNickname] = useState(false);

  const excludedTransferIds = useSyncExternalStore(
    subscribeExcludedTransferIds,
    getExcludedTransferIdsSnapshot,
    getExcludedTransferIdsServerSnapshot
  );

  const registeredType = isTypeView
    ? typeViewMatch
    : !isCashView && targetAccount
      ? normalizeRegisteredType(targetAccount.accountType)
      : null;

  const roomOverrides = useSyncExternalStore(
    subscribeRoomOverrides,
    getRoomOverridesSnapshot,
    getRoomOverridesServerSnapshot
  );

  const { accountContribution, accountCashflows, typeRoom } = useMemo(() => {
    if (!registeredType || (!targetAccount && !isTypeView)) {
      return { accountContribution: null, accountCashflows: [], typeRoom: null };
    }
    const typeManual = (contributionEntries || []).filter(
      (e) => normalizeRegisteredType(e.accountType) === registeredType
    );
    const res = buildRegisteredContributions({
      accounts: isTypeView ? scopedAccounts : [targetAccount],
      transactions: scopedTransactions,
      manualEntries: isTypeView ? typeManual : [],
      fxRate,
      targetCurrency: displayCurrency,
      excludedTransactionIds: excludedTransferIds,
      excludedOverrides: transferOverrides,
    });
    const allTypeRes = buildRegisteredContributions({
      accounts,
      transactions,
      manualEntries: typeManual,
      fxRate,
      targetCurrency: displayCurrency,
      excludedTransactionIds: excludedTransferIds,
      excludedOverrides: transferOverrides,
    });
    const roomList = buildContributionRoom({
      contributions: allTypeRes,
      overrides: roomOverrides,
      fxRate,
      targetCurrency: displayCurrency,
    });
    return {
      accountContribution: isTypeView
        ? res.byType.find((t) => t.accountType === registeredType) || null
        : res.byAccountId[targetAccount.id] || null,
      accountCashflows: res.cashflowTransactions || [],
      typeRoom: roomList.find((r) => r.accountType === registeredType) || null,
    };
  }, [
    registeredType,
    isTypeView,
    targetAccount,
    scopedAccounts,
    accounts,
    transactions,
    scopedTransactions,
    contributionEntries,
    roomOverrides,
    fxRate,
    displayCurrency,
    excludedTransferIds,
    transferOverrides,
  ]);

  const handleToggleTransferFlag = async (item) => {
    if (!item?.rawId) return;
    setTransferError('');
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
        throw new Error('Could not save transfer exclusion.');
      }
    } catch (err) {
      setTransferOverrides((prev) => {
        const copy = { ...prev };
        delete copy[txId];
        return copy;
      });
      setTransferError(err?.message || 'Could not save transfer exclusion.');
    }
  };

  const displayTargetAccount = useMemo(() => {
    if (!targetAccount) return null;
    if (nicknameOverride === undefined) return targetAccount;
    return {
      ...targetAccount,
      nickname: nicknameOverride,
      accountName: nicknameOverride || targetAccount.rawAccountName || targetAccount.accountName,
    };
  }, [targetAccount, nicknameOverride]);

  const handleSaveAccountNickname = async (e) => {
    e.preventDefault();
    if (!displayTargetAccount?.id || savingNickname) return;
    const trimmed = nicknameDraft.trim().slice(0, 60);
    const nextNickname = trimmed.length > 0 ? trimmed : null;
    setSavingNickname(true);
    setTransferError('');
    setNicknameOverride(nextNickname);
    setEditingNickname(false);

    if (isSample) {
      setSavingNickname(false);
      return;
    }

    try {
      const res = await fetch('/api/accounts/nickname', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: displayTargetAccount.id,
          nickname: nextNickname,
        }),
      });
      if (!res.ok) {
        throw new Error('Could not save account nickname.');
      }
    } catch (err) {
      setNicknameOverride(undefined);
      setTransferError(err?.message || 'Could not save account nickname.');
    } finally {
      setSavingNickname(false);
    }
  };

  const maskOrFormat = (val, curr = displayCurrency) => {
    if (hideBalances) return '$••••••';
    return formatCurrency(val, curr);
  };

  if (!isCashView && !isTypeView && !targetAccount) {
    return (
      <div className={styles.page}>
        <div className={styles.navBar}>
          <Link href="/dashboard" className={styles.backLink}>
            <ChevronLeft size={17} />
            <span>Dashboard</span>
          </Link>
        </div>
        <Card>
          <EmptyState
            title="Account not found"
            description="This account may have been disconnected or closed."
            actions={
              <Link href="/accounts">
                <Button variant="primary">View All Accounts</Button>
              </Link>
            }
          />
        </Card>
      </div>
    );
  }

  const gainVal = summary.totals.unrealizedGainDisplay;
  const gainPct = summary.totals.unrealizedGainPct;

  const hasSideBySideContrib = Boolean(registeredType && accountContribution && !isCashView);

  const activityCounts = {};
  for (const tx of scopedTransactions) {
    const k = classifyActivityFilter(tx);
    activityCounts[k] = (activityCounts[k] || 0) + 1;
  }
  const activityFilterKeys = [
    'ALL',
    ...Object.keys(ACTIVITY_FILTER_LABELS).filter((k) => k !== 'ALL' && activityCounts[k] > 0),
  ];
  const filteredActivity =
    activityFilter === 'ALL'
      ? scopedTransactions
      : scopedTransactions.filter((tx) => classifyActivityFilter(tx) === activityFilter);
  const visibleActivity = showAllActivity ? filteredActivity : filteredActivity.slice(0, 12);

  const activityCard = (
    <Card
      title={isCashView ? 'Recent Cash Activity' : 'Account Activity'}
      subtitle={`${filteredActivity.length} ${activityFilter === 'ALL'
        ? 'recorded transactions'
        : `${ACTIVITY_FILTER_LABELS[activityFilter].toLowerCase()} transactions`
        }`}
      actions={
        <button
          type="button"
          className={styles.collapseToggleBtn}
          aria-expanded={!activityCollapsed}
          aria-label={`${activityCollapsed ? 'Expand' : 'Collapse'} ${isCashView ? 'recent cash activity' : 'account activity'
            }`}
          title={activityCollapsed ? 'Expand' : 'Collapse'}
          onClick={() => setActivityCollapsed((c) => !c)}
        >
          {activityCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
        </button>
      }
    >
      {activityCollapsed ? null : scopedTransactions.length === 0 ? (
        <EmptyState
          title="No recent activity"
          description="No transactions were synced for this account in the recent history window."
        />
      ) : (
        <>
          {activityFilterKeys.length > 2 && (
            <div
              className={styles.activityFilterBar}
              role="group"
              aria-label="Filter account activity by type"
            >
              {activityFilterKeys.map((key) => {
                const count = key === 'ALL' ? scopedTransactions.length : activityCounts[key];
                return (
                  <button
                    key={`af-${key}`}
                    type="button"
                    className={`${styles.activityPill} ${activityFilter === key ? styles.activityPillActive : ''
                      }`}
                    onClick={() => {
                      setActivityFilter(key);
                      setShowAllActivity(false);
                    }}
                  >
                    {ACTIVITY_FILTER_LABELS[key]} ({count})
                  </button>
                );
              })}
            </div>
          )}

          {filteredActivity.length === 0 ? (
            <p className={styles.mutedMeta}>No transactions match this filter.</p>
          ) : (
            <div className={styles.txList}>
              {visibleActivity.map((tx) => {
                const isPos = Number(tx.totalAmount) > 0;
                return (
                  <div key={tx.id} className={styles.txRow}>
                    <div>
                      <div className={styles.txTitle}>
                        {tx.ticker
                          ? `${tx.transactionType} ${formatSymbol(tx.ticker)}`
                          : tx.description || tx.transactionType}
                      </div>
                      <div className={styles.wsRowSub}>
                        {formatShortDate(tx.transactionDate)}
                        {isCashView || isTypeView ? ` · ${tx.brokerageName} (${tx.accountName})` : ''}
                      </div>
                    </div>
                    <span
                      className={`${styles.wsRowValue} ${isPos ? styles.gainPos : ''
                        } tabular-nums`}
                    >
                      {hideBalances
                        ? '$••••'
                        : `${formatSignedCurrency(tx.totalAmount, tx.currency)} ${tx.currency}`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {filteredActivity.length > 12 && (
            <div className={styles.activityMoreRow}>
              <button
                type="button"
                className={styles.reviewActionBtn}
                onClick={() => setShowAllActivity((prev) => !prev)}
              >
                {showAllActivity ? 'Show less' : `Show all (${filteredActivity.length})`}
              </button>
            </div>
          )}
        </>
      )}
    </Card>
  );

  return (
    <div className={styles.page}>
      {/* Top Breadcrumb & Currency Bar */}
      <header className={styles.navBar}>
        <div className={styles.breadcrumbs}>
          <Link href="/dashboard" className={styles.backLink}>
            <ChevronLeft size={17} />
            <span>Dashboard</span>
          </Link>
          <span className={styles.crumbSep}>/</span>
          <Link href="/accounts" className={styles.crumbLink}>
            Accounts
          </Link>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {(isTypeView || isCashView) && brokerOptions.length > 1 && (
            <FilterPillDropdown
              prefix="Showing:"
              ariaLabel={`Filter ${isCashView ? 'cash' : typeViewMatch} by brokerage`}
              value={brokerFilter}
              options={[
                { value: 'ALL', label: 'All Brokerages', count: aggregateAccounts.length },
                ...brokerOptions.map((b) => ({
                  value: b,
                  label: b,
                  count: aggregateAccounts.filter((a) => a.brokerageName === b).length,
                })),
              ]}
              onChange={setBrokerFilter}
            />
          )}
          <div className={styles.currencySwitch} role="group" aria-label="Display currency">
            {['CAD', 'USD'].map((curr) => (
              <button
                key={curr}
                type="button"
                className={`${styles.currencyBtn} ${displayCurrency === curr ? styles.currencyBtnActive : ''
                  }`}
                onClick={() => setDisplayCurrency(curr)}
              >
                {curr}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Wealthsimple Account / Cash Hero */}
      <section className={styles.hero}>
        <div className={styles.heroMeta}>
          <span className={styles.heroEyebrow}>
            {isCashView
              ? 'Cash & Save'
              : isTypeView
                ? `Registered Accounts · ${scopedAccounts.length} ${scopedAccounts.length === 1 ? 'account' : 'accounts'
                }`
                : `${displayTargetAccount.brokerageName} · ${displayTargetAccount.currency}${displayTargetAccount.maskedAccountNumber
                  ? ` · ${displayTargetAccount.maskedAccountNumber}`
                  : ''
                }`}
          </span>
          {!isCashView && !isTypeView && editingNickname ? (
            <form className={styles.heroRenameForm} onSubmit={handleSaveAccountNickname}>
              <input
                type="text"
                className={styles.heroRenameInput}
                aria-label="Account nickname"
                placeholder={displayTargetAccount.rawAccountName || displayTargetAccount.accountName}
                value={nicknameDraft}
                onChange={(e) => setNicknameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setEditingNickname(false);
                }}
                autoFocus
                maxLength={60}
              />
              <button type="submit" className={styles.renameSaveBtn} disabled={savingNickname}>
                Save
              </button>
              <button
                type="button"
                className={styles.renameCancelBtn}
                onClick={() => setEditingNickname(false)}
              >
                Cancel
              </button>
            </form>
          ) : (
            <div className={styles.heroTitleRow}>
              <h1 className={styles.heroTitle}>
                {isCashView
                  ? 'Cash & Liquidity'
                  : isTypeView
                    ? `${typeViewMatch} Accounts`
                    : cleanAccountTitle(displayTargetAccount)}
              </h1>
              {!isCashView && !isTypeView && displayTargetAccount && (
                <button
                  type="button"
                  className={styles.renameIconBtn}
                  aria-label="Rename account"
                  title="Set account nickname"
                  onClick={() => {
                    setNicknameDraft(
                      displayTargetAccount.nickname || cleanAccountTitle(displayTargetAccount)
                    );
                    setEditingNickname(true);
                  }}
                >
                  <Pencil size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>

        <div className={styles.heroAmountRow}>
          <span className={`${styles.heroAmount} tabular-nums`}>
            {maskOrFormat(heroTotalDisplay, displayCurrency)}
          </span>
          <button
            type="button"
            className={styles.privacyBtn}
            onClick={() => setHideBalances((prev) => !prev)}
            aria-label={hideBalances ? 'Show balances' : 'Hide balances'}
          >
            {hideBalances ? <Eye size={20} /> : <EyeOff size={20} />}
          </button>
        </div>

        {!isCashView && (
          <div className={styles.heroSubStats}>
            {gainVal !== null && !hideBalances && (
              <span
                className={`${gainVal >= 0 ? styles.gainPos : styles.gainNeg
                  } tabular-nums`}
              >
                {formatSignedCurrency(gainVal, displayCurrency)}
                {gainPct !== null
                  ? ` (${formatPercent(gainPct, { signed: true, decimals: 2 })}) all time`
                  : ''}
              </span>
            )}
            <span className={`${styles.cashPill} tabular-nums`}>
              Cash:{' '}
              {maskOrFormat(
                targetAccount ? targetAccount.cashBalance : summary.totals.totalCashDisplay,
                targetAccount ? targetAccount.currency : displayCurrency
              )}
            </span>
          </div>
        )}

        {isCashView && (
          <div className={styles.heroSubStats}>
            <span className={styles.cashPill}>
              Held across {scopedAccounts.length}{' '}
              {scopedAccounts.length === 1 ? 'account' : 'accounts'}
            </span>
          </div>
        )}
      </section>

      {/* Scoped Performance & Allocation Charts */}
      <div className={styles.chartsRow}>
        <PerformanceAreaChart
          snapshots={scopedSnapshots}
          transactions={scopedTransactions}
          fxRate={fxRate}
          currency={displayCurrency}
          isSample={isSample}
        />
        <AllocationDonutChart
          byAssetClass={allocationBySymbol}
          byBrokerage={cashByBrokerage}
          byCurrency={cashByCurrency}
          bySector={sectorAllocation}
          currency={displayCurrency}
        />
      </div>

      {!isCashView && (
        <div className={styles.viewTabs} role="tablist" aria-label="Account sections">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'overview'}
            className={`${styles.viewTab} ${activeTab === 'overview' ? styles.viewTabActive : ''}`}
            onClick={() => setActiveTab('overview')}
          >
            Overview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'holdings'}
            className={`${styles.viewTab} ${activeTab === 'holdings' ? styles.viewTabActive : ''}`}
            onClick={() => setActiveTab('holdings')}
          >
            Holdings ({summary.holdings.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'activity'}
            className={`${styles.viewTab} ${activeTab === 'activity' ? styles.viewTabActive : ''}`}
            onClick={() => setActiveTab('activity')}
          >
            Activity ({scopedTransactions.length})
          </button>
          {(recurringByAccount.totalCount > 0 || isTypeView) && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'recurring'}
              className={`${styles.viewTab} ${activeTab === 'recurring' ? styles.viewTabActive : ''}`}
              onClick={() => setActiveTab('recurring')}
            >
              Recurring ({recurringByAccount.activeCount})
            </button>
          )}
        </div>
      )}

      {(isCashView || activeTab === 'overview') && isTypeView && scopedAccounts.length > 0 && (
        <section aria-label={`${typeViewMatch} accounts`} className={styles.listSection}>
          <div className={styles.sectionHeadingRow}>
            <h2 className={styles.sectionHeading}>
              Accounts ({scopedAccounts.length})
            </h2>
            <button
              type="button"
              className={styles.collapseToggleBtn}
              aria-expanded={!accountsSectionCollapsed}
              aria-label={`${accountsSectionCollapsed ? 'Expand' : 'Collapse'} accounts list`}
              title={accountsSectionCollapsed ? 'Expand' : 'Collapse'}
              onClick={() => setAccountsSectionCollapsed((c) => !c)}
            >
              {accountsSectionCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            </button>
          </div>
          {!accountsSectionCollapsed && (
            <div className={styles.typeAccountsGrid}>
              {scopedAccounts.map((acct) => (
                <Link
                  key={`ta-${acct.id}`}
                  href={`/accounts/${encodeURIComponent(acct.id)}`}
                  className={styles.typeAccountCard}
                >
                  <div className={styles.typeAccountTop}>
                    <div>
                      <div className={styles.wsRowTitle}>{cleanAccountTitle(acct)}</div>
                      <div className={styles.wsRowSub}>
                        {acct.brokerageName} · {acct.currency}
                        {acct.maskedAccountNumber ? ` · ${acct.maskedAccountNumber}` : ''}
                      </div>
                    </div>
                    <ChevronRight size={15} className={styles.chevron} />
                  </div>
                  <div className={styles.typeAccountBottom}>
                    <span className={`${styles.wsRowValue} tabular-nums`}>
                      {maskOrFormat(acct.totalBalance, acct.currency)}
                    </span>
                    <span className={`${styles.wsRowSub} tabular-nums`}>
                      Cash: {maskOrFormat(acct.cashBalance, acct.currency)}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      )}

      {(isCashView || activeTab === 'overview') && (
      <div
        className={
          hasSideBySideContrib || isCashView ? styles.contribHoldingsGrid : undefined
        }
      >
        {!isCashView && (
          <div className={hasSideBySideContrib ? styles.contribLeftCol : undefined}>
            {/* Registered Account Contributions (TFSA, FHSA, RRSP, RESP) */}
            {registeredType && accountContribution && (
              <Card
                title={`${registeredType} Contributions`}
                subtitle={
                  registeredType === 'RRSP'
                    ? `CRA RRSP contribution years (first 60 days count toward the prior year · ${displayCurrency})`
                    : `Annual and cumulative contributions until now (${displayCurrency})`
                }
                actions={
                  accountCashflows.length > 0 && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setReviewOpen((open) => !open)}
                    >
                      {reviewOpen ? 'Hide Transfers' : `Review Transfers (${accountCashflows.length})`}
                    </Button>
                  )
                }
              >
                <div className={styles.contribKpiRow}>
                  <div className={styles.contribKpi}>
                    <span className={styles.contribKpiLabel}>Total Until Now</span>
                    <span className={`${styles.contribKpiVal} tabular-nums`}>
                      {maskOrFormat(accountContribution.totalContributions, displayCurrency)}
                    </span>
                  </div>

                  {(() => {
                    const currYear = String(typeRoom?.year ?? new Date().getFullYear());
                    const currAmt = accountContribution.byYearMap[currYear]?.contributions || 0;
                    return (
                      <div className={styles.contribKpi}>
                        <span className={styles.contribKpiLabel}>{currYear} Contributions</span>
                        <span className={`${styles.contribKpiVal} tabular-nums`}>
                          {maskOrFormat(currAmt, displayCurrency)}
                        </span>
                      </div>
                    );
                  })()}

                  {typeRoom && (
                    <>
                      <div className={styles.contribKpi}>
                        <span className={styles.contribKpiLabel}>
                          {registeredType === 'RESP' ? 'Grant Target' : `${typeRoom.year} Room`}
                        </span>
                        <span className={`${styles.contribKpiVal} tabular-nums`}>
                          {maskOrFormat(typeRoom.limit, displayCurrency)}
                        </span>
                      </div>
                      <div className={styles.contribKpi}>
                        <span className={styles.contribKpiLabel}>
                          {registeredType === 'RESP' ? 'Grant Left' : `${typeRoom.year} Available`}
                        </span>
                        <span className={`${styles.contribKpiVal} ${styles.gainPos} tabular-nums`}>
                          {maskOrFormat(typeRoom.remaining, displayCurrency)}
                        </span>
                      </div>
                    </>
                  )}

                  {accountContribution.totalWithdrawals > 0 && (
                    <div className={styles.contribKpi}>
                      <span className={styles.contribKpiLabel}>Net Contributed</span>
                      <span className={`${styles.contribKpiVal} tabular-nums`}>
                        {maskOrFormat(accountContribution.netContributions, displayCurrency)}
                      </span>
                      <span className={`${styles.wsRowSub} tabular-nums`}>
                        Withdrawals: {maskOrFormat(accountContribution.totalWithdrawals, displayCurrency)}
                      </span>
                    </div>
                  )}

                  {accountContribution.totalTransfers > 0 && (
                    <div className={styles.contribKpi}>
                      <span className={styles.contribKpiLabel}>Excluded Transfers</span>
                      <span className={`${styles.contribKpiVal} tabular-nums`}>
                        {maskOrFormat(accountContribution.totalTransfers, displayCurrency)}
                      </span>
                      <span className={styles.wsRowSub}>Account-to-account moves</span>
                    </div>
                  )}

                  {accountContribution.totalGrants > 0 && (
                    <div className={styles.contribKpi}>
                      <span className={styles.contribKpiLabel}>RESP Grants</span>
                      <span className={`${styles.contribKpiVal} ${styles.gainPos} tabular-nums`}>
                        +{maskOrFormat(accountContribution.totalGrants, displayCurrency)}
                      </span>
                    </div>
                  )}
                </div>

                {accountContribution.byYear.length === 0 ? (
                  <p className={styles.wsRowSub}>
                    No deposits or contribution transactions recorded for this {registeredType} account yet.
                  </p>
                ) : (
                  <div className={styles.contribYearList}>
                    {(() => {
                      const maxYr = accountContribution.byYear.reduce(
                        (m, r) => (r.contributions > m ? r.contributions : m),
                        0
                      );
                      return accountContribution.byYear.map((yr) => (
                        <div key={`acct-cy-${yr.year}`} className={styles.contribYearRow}>
                          <span className={`${styles.contribYearLabel} tabular-nums`}>{yr.year}</span>
                          <div className={styles.contribBarTrack}>
                            <div
                              className={styles.contribBarFill}
                              style={{
                                width: `${maxYr > 0
                                  ? Math.max(4, Math.min(100, (yr.contributions / maxYr) * 100))
                                  : 0
                                  }%`,
                              }}
                            />
                          </div>
                          <div className={`${styles.contribYearRight} tabular-nums`}>
                            <span className={styles.contribYearAmt}>
                              {maskOrFormat(yr.contributions, displayCurrency)}
                            </span>
                            {yr.withdrawals > 0 && (
                              <span className={styles.wsRowSub}>
                                · Out {maskOrFormat(yr.withdrawals, displayCurrency)}
                              </span>
                            )}
                            {yr.grants > 0 && (
                              <span className={styles.gainPos}>
                                · +{maskOrFormat(yr.grants, displayCurrency)} grant
                              </span>
                            )}
                          </div>
                        </div>
                      ));
                    })()}
                  </div>
                )}

                {transferError && <p className={styles.transferErr}>{transferError}</p>}

                {reviewOpen && accountCashflows.length > 0 && (
                  <div className={styles.reviewWrap}>
                    <table className={styles.reviewTable}>
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Description</th>
                          <th className={styles.numCol}>Amount</th>
                          <th>Status</th>
                          <th className={styles.numCol}>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {accountCashflows.map((item) => {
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
                            <tr key={`acct-rev-${item.id}`}>
                              <td className="tabular-nums">
                                {formatShortDate(item.transactionDate)}
                                {item.accountType === 'RRSP' &&
                                  item.year !== item.transactionDate.slice(0, 4) && (
                                    <span className={styles.wsRowSub}> (Tax yr {item.year})</span>
                                  )}
                              </td>
                              <td className={styles.reviewDesc} title={item.description}>
                                {item.description}
                              </td>
                              <td className={`${styles.numCol} tabular-nums`}>
                                {maskOrFormat(item.amount, displayCurrency)}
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
                                    {item.isManualTransfer ? 'Count as Contribution' : 'Mark as Transfer'}
                                  </button>
                                ) : (
                                  <span className={styles.wsRowSub}>Auto</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            )}
          </div>
        )}

        {/* Cash View: Cash by Account + Recent Cash Activity side by side */}
        {isCashView ? (
          <>
            <Card
              title={`Cash by Account (${scopedAccounts.length})`}
              subtitle="Click any account to inspect holdings & activity"
            >
              <div className={styles.holdingsCardList}>
                {scopedAccounts.length === 0 ? (
                  <div style={{ padding: 20 }}>
                    <EmptyState
                      title="No cash balances"
                      description="None of your connected accounts currently hold uninvested cash."
                    />
                  </div>
                ) : (
                  [...scopedAccounts]
                    .sort((a, b) => Number(b.cashBalance || 0) - Number(a.cashBalance || 0))
                    .map((acct) => (
                      <Link
                        key={acct.id}
                        href={`/accounts/${encodeURIComponent(acct.id)}`}
                        className={styles.wsRow}
                      >
                        <div className={styles.wsRowLeft}>
                          <span className={styles.wsRowTitle}>{cleanAccountTitle(acct)}</span>
                          <span className={styles.wsRowSub}>
                            {acct.brokerageName} · {acct.currency}
                          </span>
                        </div>
                        <div className={styles.wsRowRight}>
                          <span className={`${styles.wsRowValue} tabular-nums`}>
                            {maskOrFormat(acct.cashBalance, acct.currency)}
                          </span>
                          <ChevronRight size={16} className={styles.chevron} />
                        </div>
                      </Link>
                    ))
                )}
              </div>
            </Card>
            {activityCard}
          </>
        ) : (
          <div className={hasSideBySideContrib ? styles.contribLeftCol : undefined}>
          {/* Account View: Scoped Holdings List */}
          <Card
            title={`Holdings (${summary.holdings.length})`}
            subtitle={
              Number(summary.totals.totalCashDisplay || 0) > 0
                ? `+ ${maskOrFormat(summary.totals.totalCashDisplay, displayCurrency)} uninvested cash`
                : `${summary.holdings.length} positions across ${scopedAccounts.length} ${scopedAccounts.length === 1 ? 'account' : 'accounts'
                }`
            }
            actions={
              <button
                type="button"
                className={styles.collapseToggleBtn}
                aria-expanded={!holdingsCollapsed}
                aria-label={`${holdingsCollapsed ? 'Expand' : 'Collapse'} holdings`}
                title={holdingsCollapsed ? 'Expand' : 'Collapse'}
                onClick={() => setHoldingsCollapsed((c) => !c)}
              >
                {holdingsCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
              </button>
            }
          >
            {!holdingsCollapsed && (
              <div className={styles.holdingsCardList}>
                {summary.holdings.length === 0 ? (
                  <EmptyState
                    title="No holdings in this account"
                    description={
                      Number(summary.totals.totalCashDisplay || 0) > 0
                        ? `Holds ${formatCurrency(summary.totals.totalCashDisplay, displayCurrency)} in cash.`
                        : 'No equity, ETF, or crypto positions are currently held here.'
                    }
                  />
                ) : (
                  summary.holdings.map((h) => (
                    <Link
                      key={h.id}
                      href={`/holdings/${encodeURIComponent(h.ticker)}`}
                      className={styles.holdingItem}
                    >
                      <div className={styles.holdingLeft}>
                        <InstrumentLogo
                          symbol={h.ticker}
                          assetType={h.assetType}
                          securityName={h.securityName}
                          size={38}
                          className={styles.symbolAvatar}
                        />
                        <div>
                          <div className={styles.holdingSymbol} title={h.securityName || h.ticker}>
                            <span>{formatSymbol(h.ticker)}</span>
                            <Badge tone="neutral">{h.currency}</Badge>
                          </div>
                          <div className={`${styles.wsRowSub} tabular-nums`}>
                            {formatQuantity(h.quantity)} shares
                            {h.costBasisReliable && h.averageCost !== null
                              ? ` · Avg ${formatCurrency(h.averageCost, h.currency)}`
                              : ''}
                          </div>
                        </div>
                      </div>

                      <div className={styles.holdingRight}>
                        <span className={`${styles.wsRowValue} tabular-nums`}>
                          {maskOrFormat(h.marketValueDisplay, displayCurrency)}
                        </span>
                        {h.costBasisReliable && h.unrealizedGainNative !== null && !hideBalances ? (
                          <span
                            className={`${h.unrealizedGainNative >= 0 ? styles.gainPos : styles.gainNeg
                              } tabular-nums`}
                          >
                            {formatSignedCurrency(h.unrealizedGainNative, h.currency)}
                            {h.unrealizedGainPct !== null
                              ? ` (${formatPercent(h.unrealizedGainPct, { signed: true, decimals: 2 })})`
                              : ''}
                          </span>
                        ) : (
                          <span className={styles.wsRowSub}>
                            {h.currentPrice !== null
                              ? `@ ${formatCurrency(h.currentPrice, h.currency)}`
                              : ''}
                          </span>
                        )}
                      </div>
                    </Link>
                  ))
                )}
              </div>
            )}
          </Card>
          {hasSideBySideContrib && activityCard}
        </div>
        )}
      </div>
      )}

      {!isCashView && activeTab === 'holdings' && (
        <Card
          title={`Holdings (${summary.holdings.length})`}
          subtitle={
            Number(summary.totals.totalCashDisplay || 0) > 0
              ? `+ ${maskOrFormat(summary.totals.totalCashDisplay, displayCurrency)} uninvested cash`
              : `${summary.holdings.length} positions`
          }
        >
          <div className={styles.holdingsCardList}>
            {summary.holdings.length === 0 ? (
              <EmptyState
                title="No holdings in this account"
                description="No equity, ETF, or crypto positions are currently held here."
              />
            ) : (
              summary.holdings.map((h) => (
                <Link
                  key={`tab-h-${h.id}`}
                  href={`/holdings/${encodeURIComponent(h.ticker)}`}
                  className={styles.holdingItem}
                >
                  <div className={styles.holdingLeft}>
                    <InstrumentLogo
                      symbol={h.ticker}
                      assetType={h.assetType}
                      securityName={h.securityName}
                      size={38}
                      className={styles.symbolAvatar}
                    />
                    <div>
                      <div className={styles.holdingSymbol} title={h.securityName || h.ticker}>
                        <span>{formatSymbol(h.ticker)}</span>
                        <Badge tone="neutral">{h.currency}</Badge>
                      </div>
                      <div className={`${styles.wsRowSub} tabular-nums`}>
                        {formatQuantity(h.quantity)} shares
                        {h.costBasisReliable && h.averageCost !== null
                          ? ` · Avg ${formatCurrency(h.averageCost, h.currency)}`
                          : ''}
                      </div>
                    </div>
                  </div>
                  <div className={styles.holdingRight}>
                    <span className={`${styles.wsRowValue} tabular-nums`}>
                      {maskOrFormat(h.marketValueDisplay, displayCurrency)}
                    </span>
                  </div>
                </Link>
              ))
            )}
          </div>
        </Card>
      )}

      {!isCashView && activeTab === 'activity' && activityCard}

      {!isCashView &&
        (activeTab === 'overview' || activeTab === 'recurring') &&
        (recurringByAccount.totalCount > 0 || isTypeView) && (
        <Card
          title={`Recurring Schedule (${recurringByAccount.activeCount} active)`}
          subtitle={
            Object.keys(recurringByAccount.totalMonthlyByCurrency || {}).length > 0
              ? `Total Est. Monthly: ${Object.entries(recurringByAccount.totalMonthlyByCurrency)
                .map(([ccy, amt]) => `~${maskOrFormat(amt, ccy)}/mo`)
                .join(' · ')} · Detected recurring purchases grouped by account`
              : 'Detected recurring purchases grouped by account'
          }
          actions={
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {recurringByAccount.groups.length > 1 && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const keys = recurringByAccount.groups.map(
                      (g) => g.accountId || g.accountName
                    );
                    const allCollapsed = keys.every((k) => collapsedRecurringAccounts[k]);
                    const next = {};
                    for (const k of keys) next[k] = !allCollapsed;
                    setCollapsedRecurringAccounts(next);
                  }}
                >
                  {recurringByAccount.groups.every(
                    (g) => collapsedRecurringAccounts[g.accountId || g.accountName]
                  )
                    ? 'Expand All'
                    : 'Collapse All'}
                </Button>
              )}
              {recurringByAccount.totalCount > recurringByAccount.activeCount && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowPausedRecurring((p) => !p)}
                >
                  {showPausedRecurring ? 'Hide Paused' : 'Include Paused'}
                </Button>
              )}
            </div>
          }
        >
          {recurringByAccount.groups.length === 0 ? (
            <EmptyState
              title="No recurring purchases detected"
              description="Repeated BUY orders of the same symbol and amount across 2+ dates in these accounts will appear here automatically."
            />
          ) : (
            <div className={styles.recurringAccountStack}>
              {recurringByAccount.groups.map((group) => {
                const visibleItems = showPausedRecurring
                  ? group.items
                  : group.items.filter((i) => i.isActive);
                if (visibleItems.length === 0) return null;

                const groupKey = group.accountId || group.accountName;
                const isGroupCollapsed = Boolean(collapsedRecurringAccounts[groupKey]);

                const monthlySummary = Object.entries(group.monthlyTotalsByCurrency)
                  .map(([ccy, amt]) => `~${formatCurrency(amt, ccy)} ${ccy}/mo`)
                  .join(' · ');

                const acctFunding = group.funding;
                const lowCash = Boolean(acctFunding?.isInsufficientForAccount);

                return (
                  <div
                    key={`rec-acct-${groupKey}`}
                    className={`${styles.recurringAccountGroup} ${lowCash ? styles.recurringAccountGroupLowCash : ''
                      }`}
                  >
                    <div
                      className={styles.recurringAccountHeader}
                      style={isGroupCollapsed ? { borderBottom: 'none' } : undefined}
                    >
                      <div>
                        {group.accountId ? (
                          <Link
                            href={`/accounts/${encodeURIComponent(group.accountId)}`}
                            className={styles.recurringAccountLink}
                          >
                            {group.accountName}
                          </Link>
                        ) : (
                          <span className={styles.recurringAccountLink}>{group.accountName}</span>
                        )}
                        <div className={styles.wsRowSub}>
                          {group.brokerageName} · {group.activeCount} active
                          {monthlySummary ? ` · ${monthlySummary}` : ''}
                          {acctFunding?.hasAccountAccess ? (
                            <>
                              {' · '}
                              Paid from: <strong>{acctFunding.paidFromLabel}</strong> (
                              {maskOrFormat(
                                acctFunding.accountCashNative,
                                acctFunding.accountCashCurrency
                              )}
                              )
                              {acctFunding.linkedCashAccount
                                ? ` · Linked: ${acctFunding.linkedCashAccount.name} (${maskOrFormat(
                                  acctFunding.linkedCashAccount.cashBalance,
                                  acctFunding.linkedCashAccount.currency
                                )})`
                                : acctFunding.linkedSourceLabel
                                  ? ` · Source: ${acctFunding.linkedSourceLabel}`
                                  : ''}
                            </>
                          ) : null}
                        </div>
                      </div>
                      <div className={styles.recurringHeaderRight}>
                        {lowCash && (
                          <Badge tone="red" dot>
                            Not enough cash · Short{' '}
                            {maskOrFormat(
                              acctFunding.shortfallAccountNative,
                              acctFunding.accountCashCurrency
                            )}
                          </Badge>
                        )}
                        <button
                          type="button"
                          className={styles.collapseToggleBtn}
                          aria-expanded={!isGroupCollapsed}
                          aria-label={`${isGroupCollapsed ? 'Expand' : 'Collapse'} ${group.accountName} recurring schedule`}
                          title={isGroupCollapsed ? 'Expand' : 'Collapse'}
                          onClick={() =>
                            setCollapsedRecurringAccounts((prev) => ({
                              ...prev,
                              [groupKey]: !prev[groupKey],
                            }))
                          }
                        >
                          {isGroupCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                        </button>
                      </div>
                    </div>

                    {!isGroupCollapsed && (
                      <>
                      <div className={styles.recurringTableWrap}>
                        <table className={styles.recurringTable}>
                          <thead>
                            <tr>
                              <th>Symbol</th>
                              <th>Paid From</th>
                              <th className={styles.recurringNum}>Order Amount</th>
                              <th>Cadence</th>
                              <th className={styles.recurringNum}>Est. Monthly</th>
                              <th className={styles.recurringNum}>Executions</th>
                              <th>Last Buy</th>
                              <th>Balance Check</th>
                              <th>Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {visibleItems.map((item) => {
                              const itemFunding = recurringByAccount.fundingByItemId.get(item.id);
                              const rowLowCash = itemFunding?.status === 'insufficient';
                              return (
                                <tr
                                  key={item.id}
                                  className={rowLowCash ? styles.recurringRowLowCash : undefined}
                                >
                                  <td>
                                    <Link
                                      href={`/holdings/${encodeURIComponent(item.ticker)}`}
                                      className={styles.recurringSymbolLink}
                                    >
                                      <InstrumentLogo
                                        symbol={item.ticker}
                                        securityName={item.symbol}
                                        size={24}
                                      />
                                      <strong>{item.symbol}</strong>
                                    </Link>
                                  </td>
                                  <td>
                                    <div className={styles.wsRowSub}>
                                      {itemFunding?.paidFromLabel || item.accountName}
                                    </div>
                                  </td>
                                  <td className={`${styles.recurringNum} tabular-nums`}>
                                    {maskOrFormat(item.typicalAmount, item.currency)}
                                  </td>
                                  <td>
                                    <Badge tone="blue">{item.cadence}</Badge>
                                  </td>
                                  <td className={`${styles.recurringNum} tabular-nums`}>
                                    {maskOrFormat(item.estimatedMonthly, item.currency)}/mo
                                  </td>
                                  <td className={`${styles.recurringNum} tabular-nums`}>
                                    {item.executionCount}
                                  </td>
                                  <td className="tabular-nums">{formatShortDate(item.lastDate)}</td>
                                  <td>
                                    {!itemFunding?.hasAccountAccess ? (
                                      <Badge tone="neutral">No account access</Badge>
                                    ) : itemFunding.status === 'insufficient' ? (
                                      <Badge tone="red" dot>
                                        Low cash ({maskOrFormat(itemFunding.accountCashNative, itemFunding.accountCashCurrency)})
                                      </Badge>
                                    ) : itemFunding.status === 'batch_shortfall' ? (
                                      <Badge tone="amber" dot>
                                        Batch short
                                      </Badge>
                                    ) : itemFunding.status === 'paused' ? (
                                      <Badge tone="neutral">—</Badge>
                                    ) : (
                                      <Badge tone="emerald">Covered</Badge>
                                    )}
                                  </td>
                                  <td>
                                    <Badge tone={item.isActive ? 'emerald' : 'amber'} dot>
                                      {item.isActive ? 'Active' : 'Paused'}
                                    </Badge>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      <div className={styles.recurringMobileList}>
                        {visibleItems.map((item) => {
                          const itemFunding = recurringByAccount.fundingByItemId.get(item.id);
                          const rowLowCash = itemFunding?.status === 'insufficient';
                          return (
                            <div
                              key={`mob-${item.id}`}
                              className={`${styles.recurringMobileCard} ${
                                rowLowCash ? styles.recurringRowLowCash : ''
                              }`}
                            >
                              <div className={styles.recurringMobileTop}>
                                <Link
                                  href={`/holdings/${encodeURIComponent(item.ticker)}`}
                                  className={styles.recurringSymbolLink}
                                >
                                  <InstrumentLogo
                                    symbol={item.ticker}
                                    securityName={item.symbol}
                                    size={24}
                                  />
                                  <strong>{item.symbol}</strong>
                                </Link>
                                <strong className="tabular-nums">
                                  {maskOrFormat(item.typicalAmount, item.currency)}
                                </strong>
                              </div>
                              <div className={styles.wsRowSub}>
                                Paid from {itemFunding?.paidFromLabel || item.accountName} ·{' '}
                                {maskOrFormat(item.estimatedMonthly, item.currency)}/mo ·{' '}
                                {item.executionCount}× · Last {formatShortDate(item.lastDate)}
                              </div>
                              <div className={styles.recurringMobileBadges}>
                                <Badge tone="blue">{item.cadence}</Badge>
                                <Badge tone={item.isActive ? 'emerald' : 'amber'} dot>
                                  {item.isActive ? 'Active' : 'Paused'}
                                </Badge>
                                {!itemFunding?.hasAccountAccess ? (
                                  <Badge tone="neutral">No account access</Badge>
                                ) : itemFunding.status === 'insufficient' ? (
                                  <Badge tone="red" dot>
                                    Low cash ({maskOrFormat(itemFunding.accountCashNative, itemFunding.accountCashCurrency)})
                                  </Badge>
                                ) : itemFunding.status === 'batch_shortfall' ? (
                                  <Badge tone="amber" dot>
                                    Batch short
                                  </Badge>
                                ) : itemFunding.status === 'paused' ? (
                                  <Badge tone="neutral">—</Badge>
                                ) : (
                                  <Badge tone="emerald">Covered</Badge>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {!hasSideBySideContrib && !isCashView && activeTab === 'overview' && activityCard}
    </div>
  );
}
