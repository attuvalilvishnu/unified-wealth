'use client';

import {
  assetMixText,
  documentedGain,
  PLAN_ACCOUNTS,
  planFundOf,
  planHistory,
  planLatestGain,
  statementRate,
  statementRateText,
  statementDate,
} from '@/lib/portfolio/planAccounts';
import { startTransition, useCallback, useEffect, useMemo, useState, useSyncExternalStore, useRef } from 'react';
import { useSwipeTabs } from '@/lib/hooks/useSwipeTabs';
import Link from 'next/link';
import { PositionLink } from '@/components/common/PositionLink';
import { useRouter } from 'next/navigation';
import { useRefreshPages } from '@/lib/hooks/useRefreshPages';
import {
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  PieChart,
  FileText,
  GraduationCap,
  Pencil,
  Settings,
} from 'lucide-react';
import { AllocationDonutChart } from '@/components/charts/AllocationDonutChart';
import { PerformanceAreaChart } from '@/components/charts/PerformanceAreaChart';
import { CurrencySwitch } from '@/components/common/CurrencySwitch';
import { ActivityFeed } from '@/components/common/ActivityFeed';
import { PauseRecurringButton } from '@/components/recurring/PauseRecurringButton';
import { Badge } from '@/components/common/Badge';
import { AccountDocumentsModal } from './AccountDocumentsModal';
import { CsvImportModal } from '@/components/brokerage/CsvImportModal';
import { ContributionUploadModal } from './ContributionUploadModal';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { BrokerageTabs } from '@/components/common/BrokerageTabs';
import { useCompactViewport } from '@/lib/hooks/useCompactViewport';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { Modal, ModalHeaderButton } from '@/components/common/Modal';
import { DividendBreakdown } from '@/components/dividends/DividendBreakdown';
import { DividendsHeading } from '@/components/dividends/DividendsHeading';
import { AccountSettingsForm } from './AccountSettingsForm';
import { usePreferences, useBrokerageLabel } from '@/components/layout/PreferencesContext';
import {
  buildPortfolioSummary,
  computeEstimatedTotalReturn,
  excludeOwnTransfers,
  hasUnmarkedTransfer,
  convertCurrency,
} from '@/lib/portfolio/calculator';
import {
  cleanAccountLabel,
  getInvestedAccountIds,
  isSavingsAccount,
} from '@/lib/portfolio/accountLabel';
import { ACTIVITY_FILTER_LABELS, classifyActivityFilter } from '@/lib/portfolio/activityFilters';
import { listBrokerages } from '@/lib/portfolio/brokerages';
import { maskAccountNumber } from '@/lib/portfolio/accountNumber';
import {
  buildDividendAnalytics,
  dividendsForPeriod,
  EXPECTED_PERIOD,
  formatPayoutCount,
} from '@/lib/portfolio/dividends';
import { computeEstimatedHoldingReturn } from '@/lib/portfolio/holdingReturns';
import {
  buildContributionRoom,
  getRoomOverridesServerSnapshot,
  getRoomOverridesSnapshot,
  getRoomStatus,
  subscribeRoomOverrides,
} from '@/lib/portfolio/contributionLimits';
import {
  buildRegisteredContributions,
  getExcludedTransferIdsServerSnapshot,
  getExcludedTransferIdsSnapshot,
  normalizeRegisteredType,
  REGISTERED_ACCOUNT_TYPES,
  scopeContributionsToBrokerage,
  subscribeExcludedTransferIds,
  toggleExcludedTransferId,
} from '@/lib/portfolio/contributions';
import { computePortfolioSectorBreakdown } from '@/lib/portfolio/sectorBreakdown';
import { useFundProfiles } from '@/lib/market/useFundProfiles';
import {
  detectRecurringPurchases,
  estimateNextRecurringDate,
  evaluateRecurringFunding,
  getStockRecurringItems,
  groupStockRecurringItems,
} from '@/lib/portfolio/recurringPurchases';
import {
  formatCurrency,
  getAccountDisplayName,
  formatPercent,
  formatQuantity,
  formatShortDate,
  formatSignedCurrency,
  formatSymbol,
  inView,
} from '@/utils/format';
import { marketDayName, marketDayOf } from '@/lib/portfolio/dayChange';
import { useMarketRefresh } from '@/lib/hooks/useMarketRefresh';
import { InterestCard } from './InterestCard';
import { RespGrant, useRespBeneficiary } from './RespGrant';
import styles from './AccountDetailClient.module.css';

function cleanAccountTitle(acct) {
  return getAccountDisplayName(acct);
}

function getAccountPageDisplayName(acct) {
  return cleanAccountLabel(acct);
}

function formatEstimatedNextRecurringDate(item) {
  const date = estimateNextRecurringDate(item);
  return date ? formatRecurringDate(date) : null;
}

function formatRecurringDate(value) {
  const date = new Date(`${String(value || '').slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return formatShortDate(value);
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(date);
}

// Accounts added by hand (a group plan): their history from the statements, as chart snapshots
function planSnapshots(holdings, fxRateValue) {
  const history = planHistory(holdings);
  if (history.length < 2) return null;
  const rate = fxRateValue > 0 ? fxRateValue : 1.4;
  return history.map((point) => ({
    id: `statement-${point.date}`,
    snapshotDate: point.date,
    totalValueCad: point.value,
    totalValueUsd: Number((point.value / rate).toFixed(2)),
    totalInvestedCad: point.putIn,
    totalCashCad: null,
    netDepositsCad: point.putIn,
    fxRateUsed: rate,
    snapshotSource: 'scoped',
  }));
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

/** Adds up the holdings that have a known return; the percentage is based on their starting value. */
function sumReturns(holdings, getReturn) {
  const known = holdings.filter((holding) => getReturn(holding) !== null);
  if (known.length === 0) return null;
  const value = known.reduce((sum, holding) => sum + getReturn(holding), 0);
  const base =
    known.reduce((sum, holding) => sum + Number(holding.marketValueDisplay || 0), 0) - value;
  return { value, pct: base > 0 ? (value / base) * 100 : null, count: known.length };
}

/** "Today +$12.00 (+0.50%)", or only the percentage when balances are hidden. */
function ReturnLine({ label, value, pct, currency, hideBalances, note = '' }) {
  const amount = hideBalances ? null : formatSignedCurrency(value, currency);
  const percent =
    pct !== null && pct !== undefined ? formatPercent(pct, { signed: true, decimals: 2 }) : null;
  const tone = value > 0 ? styles.gainPos : value < 0 ? styles.gainNeg : '';
  return (
    <span className={`${styles.returnLine} tabular-nums`}>
      {label}{' '}
      <span className={tone}>
        {amount && percent ? `${amount} (${percent})` : amount || percent || '$••••••'}
      </span>
      {note}
    </span>
  );
}

// The accounts added by hand in view, together: the gain their statements show (exact, or
// estimated from each plan's own rate of return) and the money put in, in CAD
export function planGainTotal(holdings = []) {
  if (holdings.length === 0 || holdings.some((h) => h.source !== 'manual')) return null;
  const byAccount = new Map();
  for (const h of holdings) byAccount.set(h.accountId, [...(byAccount.get(h.accountId) || []), h]);
  let gain = 0;
  let putIn = 0;
  let approximate = false;
  let any = false;
  const oneYears = [];
  for (const own of byAccount.values()) {
    const shown = documentedGain(own);
    if (!shown || shown.estimate === null) continue;
    any = true;
    oneYears.push(Number.isFinite(Number(shown.returns?.oneYear)) ? Number(shown.returns.oneYear) : null);
    gain += shown.estimate;
    putIn += shown.putIn;
    approximate = approximate || shown.approximate;
  }
  if (!any) return null;
  return {
    gain: Math.round(gain * 100) / 100,
    putIn: Math.round(putIn * 100) / 100,
    pct: putIn > 0 ? (gain / putIn) * 100 : null,
    approximate,
    // The statement's own 1-year rate of return, for one account (each plan has its own)
    oneYear: oneYears.length === 1 ? oneYears[0] : null,
    // And its rate since the first contribution, as the statement gives it
    rateText: byAccount.size === 1 ? statementRateText(statementRate(holdings)) : null,
  };
}

// The gain of accounts added by hand over the chart's range (all time when it is ALL): the change in
// their value less the money put in over it, with the percentage on what was there plus half of it
export function planRangeGain(allTime, range) {
  const snaps = range?.snapshots || [];
  if (!range || range.timeframe === 'ALL' || snaps.length < 2) return allTime;
  const first = snaps[0];
  const last = snaps.at(-1);
  if (first.totalInvestedCad == null || last.totalInvestedCad == null) return allTime;
  const putIn = Number(last.totalInvestedCad) - Number(first.totalInvestedCad);
  const gain = Number(last.totalValueCad) - Number(first.totalValueCad) - putIn;
  const base = Number(first.totalValueCad) + putIn / 2;
  return {
    ...allTime,
    gain: Math.round(gain * 100) / 100,
    putIn: Math.round(putIn * 100) / 100,
    pct: base > 0 ? (gain / base) * 100 : null,
    oneYear: null,
    timeframe: range.timeframe,
  };
}

// A group plan's account: the gain its statements show (exact, or estimated from its own rate of
// return since the first contribution), and the statements still missing
export function planGainLine(holdings, displayCurrency = 'CAD', usdToCad = null) {
  const shown = documentedGain(holdings);
  if (!shown || shown.estimate === null) return null;
  const first = statementDate(shown.returns?.firstContribution);
  // The statements are in CAD; with the page in USD, in US dollars
  const money = (n) => {
    const v = inView(n, 'CAD', displayCurrency, usdToCad);
    return formatCurrency(v.amount, v.currency);
  };
  const parts = [
    `${shown.estimate >= 0 ? '+' : ''}${money(shown.estimate)} gain${
      shown.approximate ? ' (approx.)' : ''
    }${first ? ` since ${first}` : ''}, ${money(shown.putIn)} put in`,
  ];
  if (shown.approximate && Number.isFinite(Number(shown.returns?.sinceFirst))) {
    parts.push(`from the statement's ${shown.returns.sinceFirst}% return`);
  }
  if (Number.isFinite(Number(shown.returns?.oneYear)) && shown.returns.oneYear !== null) {
    parts.push(`${shown.returns.oneYear}% in 1 year`);
  }
  if (shown.missing.length > 0) {
    parts.push(
      `exact with the ${shown.missing.map((day) => statementDate(day)).join(', ')} ${
        shown.missing.length === 1 ? 'statement' : 'statements'
      }`
    );
  }
  return parts.join(' · ');
}

// A group plan's fund, as its statement gives it: units × unit price, and the statement's date
function fundLine(holding) {
  const fund = planFundOf(holding);
  const day = statementDate(fund?.asOf);
  return `${Number(holding.quantity || 0)} units × ${formatCurrency(holding.currentPrice, holding.currency)}${
    day ? ` · as of ${day}` : ''
  }`;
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
  // On a phone, a swipe across the page moves between the tabs.
  const swipeTabsRef = useRef(null);
  useSwipeTabs(swipeTabsRef);
  const brokerageLabel = useBrokerageLabel();
  const router = useRouter();
  const refreshPages = useRefreshPages();
  const {
    displayCurrency,
    setDisplayCurrency,
    hideBalances,
    toggleHideBalances,
    recurringStatus,
    setRecurringStatus,
  } = usePreferences();
  const [brokerFilter, setBrokerFilter] = useState('ALL');
  const [documentsOpen, setDocumentsOpen] = useState(false);
  // An upload opened from Statements & documents, which shows again (reloaded) once it closes
  const [documentsUpload, setDocumentsUpload] = useState(null);
  const [documentsReload, setDocumentsReload] = useState(0);
  const backToDocuments = () => {
    setDocumentsUpload(null);
    setDocumentsReload((n) => n + 1);
    setDocumentsOpen(true);
  };
  const [activityFilter, setActivityFilter] = useState('ALL');
  const [dividendPeriod, setDividendPeriod] = useState('ALL');
  const [showAllActivity, setShowAllActivity] = useState(false);

  const typeViewMatch = REGISTERED_ACCOUNT_TYPES.includes(String(accountId || '').toUpperCase())
    ? String(accountId).toUpperCase()
    : null;
  const isTypeView = Boolean(typeViewMatch);
  // Laptops, on an account type's page: CAD / USD at the end of the brokerage row, which stays in
  // place (one account has no brokerage row: it stays in the top bar)
  const wideScreen = !useCompactViewport(1000);
  const currencyInRow = isTypeView && wideScreen;

  const targetAccount = useMemo(
    () => (isTypeView ? null : accounts.find((a) => a.id === accountId) || null),
    [accounts, accountId, isTypeView]
  );
  const isBankAccount = Boolean(
    targetAccount &&
      // The user's own choice comes before what the name suggests.
      (targetAccount.accountUse && !getInvestedAccountIds(holdings).has(targetAccount.id)
        ? targetAccount.accountUse === 'cash'
        : String(targetAccount.accountType || '').trim().toUpperCase() === 'CASH' ||
        /\b(checking|chequing|savings|deposit|bank|msb)\b|cash\s*(?:&|and)\s*save/i.test(
          `${targetAccount.accountType || ''} ${
            targetAccount.nickname || targetAccount.rawAccountName || targetAccount.accountName || ''
          }`
        ))
  );
  // Combined type pages (e.g. /accounts/TFSA) share the single-account design but have no targetAccount.
  const isStockAccountView = isTypeView || Boolean(targetAccount && !isBankAccount);
  const isBankAccountView = Boolean(targetAccount && isBankAccount);
  const isCompactAccountView = isStockAccountView || isBankAccountView;

  const aggregateAccounts = useMemo(() => {
    if (isTypeView) {
      return accounts.filter((a) => normalizeRegisteredType(a.accountType) === typeViewMatch);
    }
    return [];
  }, [accounts, isTypeView, typeViewMatch]);

  const brokerOptions = useMemo(() => listBrokerages(aggregateAccounts), [aggregateAccounts]);

  const scopedAccounts = useMemo(() => {
    if (isTypeView) {
      return brokerFilter === 'ALL'
        ? aggregateAccounts
        : aggregateAccounts.filter((a) => a.brokerageName === brokerFilter);
    }
    return targetAccount ? [targetAccount] : [];
  }, [isTypeView, aggregateAccounts, brokerFilter, targetAccount]);
  // What the receipt upload compares saved amounts with: the contributions seen in transactions
  const autoOnlyContributions = useMemo(
    () =>
      documentsUpload === 'receipts'
        ? buildRegisteredContributions({
            accounts,
            transactions,
            manualEntries: [],
            fxRate,
            targetCurrency: displayCurrency,
          })
        : null,
    [documentsUpload, accounts, transactions, fxRate, displayCurrency]
  );
  // A broker added by hand (a group plan): its statements and documents are kept here, as there
  // is nothing to sync
  const isHandAdded = (account) => String(account?.id || '').startsWith('manual:');
  const documentsBroker = targetAccount
    ? isHandAdded(targetAccount)
      ? targetAccount.brokerageName
      : null
    : isTypeView &&
        brokerFilter !== 'ALL' &&
        scopedAccounts.length > 0 &&
        scopedAccounts.every(isHandAdded)
      ? brokerFilter
      : null;

  const scopedHoldings = useMemo(() => {
    if (isTypeView) {
      const ids = new Set(scopedAccounts.map((a) => a.id));
      return holdings.filter((h) => ids.has(h.accountId));
    }
    if (!targetAccount) return [];
    return holdings.filter((h) => h.accountId === targetAccount.id);
  }, [holdings, isTypeView, scopedAccounts, targetAccount]);

  const scopedTransactions = useMemo(() => {
    if (isTypeView) {
      const ids = new Set(scopedAccounts.map((a) => a.id));
      return transactions.filter((tx) => ids.has(tx.accountId));
    }
    if (!targetAccount) return [];
    return transactions.filter((tx) => tx.accountId === targetAccount.id);
  }, [transactions, isTypeView, scopedAccounts, targetAccount]);

  // Same calculation as the Dividends page, so the two always agree.
  const dividends = useMemo(() => {
    const analyse = (rows, held = []) =>
      buildDividendAnalytics({ transactions: rows, holdings: held, fxRate, displayCurrency });
    return {
      ...analyse(scopedTransactions, scopedHoldings),
      byAccountId: new Map(
        scopedAccounts.map((account) => [
          account.id,
          analyse(scopedTransactions.filter((tx) => tx.accountId === account.id)).totals
            .totalEarned,
        ])
      ),
    };
  }, [scopedTransactions, scopedHoldings, scopedAccounts, fxRate, displayCurrency]);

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

  const stockSymbols = useMemo(
    () =>
      Array.from(
        new Set(
          isStockAccountView
            ? scopedHoldings
                .filter((holding) => String(holding.assetType || '').toUpperCase() !== 'CASH')
                .map((holding) => String(holding.ticker || '').trim().toUpperCase())
                .filter(Boolean)
            : []
        )
      ),
    [isStockAccountView, scopedHoldings]
  );
  const [liveQuotes, setLiveQuotes] = useState({});
  const [quoteError, setQuoteError] = useState('');
  const [stockHoldingSort, setStockHoldingSort] = useState('today');
  const [accountDetailsOpen, setAccountDetailsOpen] = useState(false);
  const [allocationOpen, setAllocationOpen] = useState(false);
  const [stockAccountPickerOpen, setStockAccountPickerOpen] = useState(false);

  const marketRefresh = useMarketRefresh();
  useEffect(() => {
    if (!isStockAccountView || isSample || stockSymbols.length === 0) return undefined;

    let cancelled = false;

    fetch(`/api/instruments/quotes?symbols=${encodeURIComponent(stockSymbols.join(','))}`)
      .then((response) => {
        if (!response.ok) throw new Error('Could not load daily market changes.');
        return response.json();
      })
      .then((data) => {
        if (!data?.quotes || typeof data.quotes !== 'object' || Array.isArray(data.quotes)) {
          throw new Error('Could not load daily market changes.');
        }
        const hasDailyQuotes = stockSymbols.some((symbol) => {
          const quote = data.quotes[symbol] || data.quotes[formatSymbol(symbol)];
          return [quote?.dayChangePct, quote?.dayChange].some(
            (value) => value !== null && value !== undefined && Number.isFinite(Number(value))
          );
        });
        if (!cancelled) {
          setLiveQuotes(data.quotes);
          setQuoteError(
            hasDailyQuotes ? '' : 'Daily market changes are unavailable.'
          );
        }
      })
      .catch(() => {
        if (cancelled) return;
        setLiveQuotes({});
        setQuoteError('Daily market changes are unavailable.');
      });

    return () => {
      cancelled = true;
    };
  }, [isStockAccountView, isSample, stockSymbols, marketRefresh]);

  const sortedStockHoldings = useMemo(() => {
    const enriched = summary.holdings.map((holding) => {
      const symbol = String(holding.ticker || '').trim().toUpperCase();
      const quote = liveQuotes[symbol] || liveQuotes[formatSymbol(symbol)] || null;
      const dayChangePct = quote?.dayChangePct ?? (isSample ? holding.dayChangePct : null);
      const nativeDayChange =
        quote && Number.isFinite(Number(quote.dayChange))
          ? Number(quote.dayChange) * Number(holding.quantity || 0)
          : null;
      const dailyRatio = Number(dayChangePct) / 100;
      const dayChangeDisplay =
        nativeDayChange !== null
          ? convertCurrency(
              nativeDayChange,
              holding.currency,
              displayCurrency,
              fxRate?.rate || null
            )
          : dayChangePct !== null &&
              Number.isFinite(dailyRatio) &&
              dailyRatio > -1
            ? (Number(holding.marketValueDisplay || 0) * dailyRatio) / (1 + dailyRatio)
            : null;
      const estimatedTotalReturn = computeEstimatedHoldingReturn({
        ticker: holding.ticker,
        transactions: scopedTransactions.filter((tx) => tx.accountId === holding.accountId),
        currentValue: holding.marketValueDisplay,
        currentCostBasis:
          holding.costBasisReliable && holding.costTotalNative !== null
            ? convertCurrency(
                holding.costTotalNative,
                holding.currency,
                displayCurrency,
                fxRate?.rate || null
              )
            : null,
        currency: displayCurrency,
        usdToCadRate: fxRate?.rate || null,
      });

      const dayOfChange = quote?.marketTime ? marketDayOf(quote.marketTime) : null;
      return { ...holding, dayChangePct, dayOfChange, dayChangeDisplay, estimatedTotalReturn };
    });

    return enriched.sort((a, b) => {
      if (stockHoldingSort === 'marketValue') {
        return Number(b.marketValueDisplay || 0) - Number(a.marketValueDisplay || 0);
      }
      if (stockHoldingSort === 'return') {
        return Number(b.unrealizedGainPct ?? Number.NEGATIVE_INFINITY) -
          Number(a.unrealizedGainPct ?? Number.NEGATIVE_INFINITY);
      }
      const aChange = a.dayChangeDisplay;
      const bChange = b.dayChangeDisplay;
      if (aChange === null) return bChange === null ? 0 : 1;
      if (bChange === null) return -1;
      return bChange - aChange;
    });
  }, [
    summary.holdings,
    liveQuotes,
    displayCurrency,
    fxRate,
    scopedTransactions,
    stockHoldingSort,
    isSample,
  ]);

  const [showPausedRecurring, setShowPausedRecurring] = useState(false);
  const [stockRecurringModalOpen, setStockRecurringModalOpen] = useState(false);
  const [accountsSectionCollapsed, setAccountsSectionCollapsed] = useState(false);
  const [contributionYearsOpen, setContributionYearsOpen] = useState(true);
  const [collapsedRecurringAccounts, setCollapsedRecurringAccounts] = useState({});
  const [holdingsCollapsed, setHoldingsCollapsed] = useState(false);
  const [activityCollapsed, setActivityCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState('overview');

  const recurringByAccount = useMemo(() => {
    const detected = detectRecurringPurchases(scopedTransactions, { statuses: recurringStatus });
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
  }, [scopedTransactions, scopedAccounts, fxRate, recurringStatus]);

  const { stockRecurringItems, stockRecurringGroups } = useMemo(() => {
    const items = [];
    const groups = [];
    for (const account of isStockAccountView ? scopedAccounts : []) {
      const accountItems = getStockRecurringItems(
        recurringByAccount.groups
          .filter((group) => group.accountId === account.id)
          .flatMap((group) => group.items)
      );
      items.push(...accountItems);
      // Grouped per account so the latest buy amount never comes from a different account.
      groups.push(
        ...groupStockRecurringItems(
          accountItems,
          scopedTransactions.filter((tx) => tx.accountId === account.id)
        )
      );
    }
    return { stockRecurringItems: items, stockRecurringGroups: groups };
  }, [isStockAccountView, scopedAccounts, recurringByAccount.groups, scopedTransactions]);
  const featuredStockRecurringGroups = useMemo(
    () => stockRecurringGroups.slice(0, 2),
    [stockRecurringGroups]
  );

  // Each holding's sectors from live sources (the fund companies' files, else Yahoo)
  const fundProfiles = useFundProfiles((summary.holdings || []).map((h) => h.ticker));
  const sectorAllocation = useMemo(
    () => computePortfolioSectorBreakdown(summary.holdings, fundProfiles),
    [summary.holdings, fundProfiles]
  );

  // Account total value: for a specific account, prefer account.totalBalance if holdings+cash is 0
  const heroTotalDisplay = useMemo(() => {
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
  }, [isTypeView, scopedAccounts, summary.totals, targetAccount, displayCurrency, fxRate]);

  const heroTotalCad = useMemo(() => {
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
  }, [isTypeView, scopedAccounts, summary.totals, targetAccount, fxRate]);

  const [chartRange, setChartRange] = useState(null);
  const [editingValue, setEditingValue] = useState(false);
  const [valueDraft, setValueDraft] = useState('');
  const [savingValue, setSavingValue] = useState(false);
  const [valueError, setValueError] = useState('');
  // The chart's range, kept only when it really changes (its period or its end points), so telling
  // it again on each render is not a change
  const onChartRange = useCallback(({ timeframe, snapshots: snaps = [] }) => {
    const ends = snaps.length >= 2 ? [snaps[0], snaps.at(-1)] : [];
    const key = [
      timeframe,
      ...ends.map((x) => `${x.snapshotDate}:${x.totalValueCad}:${x.totalInvestedCad}`),
    ].join('|');
    setChartRange((prev) => (prev?.key === key ? prev : { key, timeframe, snapshots: ends }));
  }, []);
  const scopedSnapshots = useMemo(
    () =>
      planSnapshots(scopedHoldings, fxRate?.rate || 1.4) ||
      buildScopedSnapshots({
        currentTotalCad: heroTotalCad,
        transactions: scopedTransactions,
        fxRateValue: fxRate?.rate || 1.4,
      }),
    [heroTotalCad, scopedTransactions, fxRate, scopedHoldings]
  );

  const allocationBySymbol = useMemo(() => {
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
  }, [summary.holdings, summary.totals.totalCashDisplay]);

  const [reviewOpen, setReviewOpen] = useState(false);
  const [transferOverrides, setTransferOverrides] = useState({});
  const [transferError, setTransferError] = useState('');
  const [nicknameOverride, setNicknameOverride] = useState(undefined);
  // A use saved on this page, shown without reloading it
  const [useOverride, setUseOverride] = useState(null);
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
    : targetAccount
      ? normalizeRegisteredType(targetAccount.accountType)
      : null;

  const roomOverrides = useSyncExternalStore(
    subscribeRoomOverrides,
    getRoomOverridesSnapshot,
    getRoomOverridesServerSnapshot
  );

  // An RESP account: its beneficiary's grant for the year, in Canadian dollars like the CESG rules
  // On the combined RESP page, when there is only one RESP account: that one.
  const onlyRespAccount =
    registeredType === 'RESP' && isTypeView
      ? (() => {
          const list = (scopedAccounts || []).filter((a) => normalizeRegisteredType(a.accountType) === 'RESP');
          return list.length === 1 ? list[0] : null;
        })()
      : null;
  const respAccount = registeredType === 'RESP' ? (isTypeView ? onlyRespAccount : targetAccount) : null;
  const respAccountId = respAccount?.id || null;
  const respBeneficiary = useRespBeneficiary(respAccountId);
  const [grantDetailsOpen, setGrantDetailsOpen] = useState(false);
  const respByYearCad = useMemo(() => {
    if (!respAccountId) return { byYear: [], grants: [] };
    const res = buildRegisteredContributions({
      accounts: [respAccount],
      transactions: scopedTransactions,
      fxRate,
      targetCurrency: 'CAD',
      excludedTransactionIds: excludedTransferIds,
      excludedOverrides: transferOverrides,
    });
    const row = res.byType.find((t) => t.accountType === 'RESP');
    return {
      byYear: row?.byYear || [],
      grants: (row?.transactions || []).filter((item) => item.kind === 'grant'),
    };
  }, [respAccountId, respAccount, scopedTransactions, fxRate, excludedTransferIds, transferOverrides]);

  const { accountContribution, accountCashflows, typeContribution, typeRoom } = useMemo(() => {
    if (!registeredType || (!targetAccount && !isTypeView)) {
      return {
        accountContribution: null,
        accountCashflows: [],
        typeContribution: null,
        typeRoom: null,
      };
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
        : // Worked out with every account and saved receipt, so a receipt of its broker counts here
          allTypeRes.byAccountId[targetAccount.id] || res.byAccountId[targetAccount.id] || null,
      accountCashflows: res.cashflowTransactions || [],
      typeContribution: allTypeRes.byType.find((t) => t.accountType === registeredType) || null,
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

  // A pension plan (RPP) has no room: its contributions by year are the member's own, as saved
  // from receipts or the plan's app (a total for the year wins over the parts of it)
  const pensionView =
    !isTypeView && String(targetAccount?.accountType || '').toUpperCase() === 'RPP';
  const pensionContribution = useMemo(() => {
    if (!pensionView) return null;
    const broker = String(targetAccount?.brokerageName || '').trim().toLowerCase();
    const ofPlan = (contributionEntries || []).filter(
      (e) =>
        String(e.accountType || '').toUpperCase() === 'RPP' &&
        (!e.institution || String(e.institution).trim().toLowerCase() === broker)
    );
    const byYearMap = {};
    for (const year of [...new Set(ofPlan.map((e) => String(e.taxYear)))]) {
      const entries = ofPlan.filter((e) => String(e.taxYear) === year);
      const totals = entries
        .filter((e) => e.mode === 'override')
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      const amount = totals.length
        ? Number(totals[0].amount || 0)
        : entries.reduce((sum, e) => sum + Number(e.amount || 0), 0);
      byYearMap[year] = { year, contributions: amount, withdrawals: 0, grants: 0, manualEntries: [] };
    }
    const byYear = Object.values(byYearMap).sort((a, b) => Number(b.year) - Number(a.year));
    return {
      byYear,
      byYearMap,
      accounts: [],
      totalContributions: byYear.reduce((sum, yr) => sum + yr.contributions, 0),
    };
  }, [pensionView, targetAccount, contributionEntries]);

  // A single account shows its own contributions, and a combined page those of the chosen
  // brokerage. The room always covers every account of the type.
  const shownContribution = useMemo(() => {
    if (pensionView) return pensionContribution;
    if (!isTypeView) return accountContribution;
    if (brokerFilter === 'ALL' || !typeContribution) return typeContribution;
    const scoped = scopeContributionsToBrokerage(
      { byType: [typeContribution], cashflowTransactions: [] },
      brokerFilter
    );
    return scoped.byType[0] || null;
  }, [isTypeView, accountContribution, typeContribution, brokerFilter, pensionView, pensionContribution]);

  // Years that only contain transfers or grants are left out.
  const contributionYears = useMemo(() => {
    const years = (shownContribution?.byYear || []).filter(
      (yr) => yr.contributions > 0 || yr.withdrawals > 0
    );
    const largest = Math.max(0, ...years.map((yr) => yr.contributions));
    const sources = (shownContribution?.accounts || []).map((source) => {
      const account = accounts.find((a) => a.id === source.accountId);
      return {
        ...source,
        name: account ? cleanAccountLabel(account) : source.accountName,
      };
    });
    return years.map((yr) => {
      const from = sources
        .map((source) => ({
          accountId: source.accountId,
          brokerageName: source.brokerageName,
          label: source.name,
          amount: source.byYearMap?.[yr.year]?.contributions || 0,
        }))
        .filter((source) => source.amount > 0)
        .sort((a, b) => b.amount - a.amount);
      // A CRA total or a manual entry is not tied to an account.
      const rest = isTypeView
        ? yr.contributions - from.reduce((sum, source) => sum + source.amount, 0)
        : 0;
      // What was added by hand or from a document, by the broker it names (a group plan's
      // receipts), when those entries make up all of it
      // Those counted in an account are among `from` already
      const entries = (yr.manualEntries || []).filter(
        (e) => e.mode !== 'override' && !e.accountId
      );
      const byBroker = new Map();
      for (const e of entries) {
        const spousal = /\bspousal\b/i.test(e.description || '');
        const key = `${e.institution || ''}|${spousal}`;
        const part = byBroker.get(key) || {
          key,
          brokerageName: e.institution || '',
          spousal,
          amount: 0,
        };
        part.amount += Number(e.amount || 0);
        byBroker.set(key, part);
      }
      const parts = [...byBroker.values()].sort((a, b) => b.amount - a.amount);
      const partsTotal = parts.reduce((sum, part) => sum + part.amount, 0);
      const restParts =
        parts.length > 0 &&
        yr.sourceMode !== 'cra' &&
        yr.sourceMode !== 'verified' &&
        Math.abs(partsTotal - rest) < 0.01
          ? parts
          : null;
      return {
        ...yr,
        barPct: yr.contributions > 0 ? Math.max(4, (yr.contributions / largest) * 100) : 0,
        from,
        rest: Math.abs(rest) >= 0.01 ? rest : 0,
        restParts,
      };
    });
  }, [shownContribution, accounts, isTypeView]);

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
    const saved = useOverride ? { ...targetAccount, accountUse: useOverride } : targetAccount;
    if (nicknameOverride === undefined) return saved;
    return {
      ...saved,
      nickname: nicknameOverride,
      accountName: getAccountDisplayName({
        ...targetAccount,
        nickname: nicknameOverride,
        accountName: targetAccount.rawAccountName || targetAccount.accountName,
      }),
    };
  }, [targetAccount, nicknameOverride, useOverride]);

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
      // The name shows here at once, without reloading the page; the save marks the other
      // pages to load it when next opened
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
  // A CAD amount (the RESP grant), in US dollars with the page in USD
  const maskCad = (val) => {
    const shown = inView(val, 'CAD', displayCurrency, fxRate?.rate);
    return maskOrFormat(shown.amount, shown.currency);
  };

  if (!isTypeView && !targetAccount) {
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
                <Button variant="primary">View all accounts</Button>
              </Link>
            }
          />
        </Card>
      </div>
    );
  }

  const gainVal = summary.totals.unrealizedGainDisplay;
  const gainPct = summary.totals.unrealizedGainPct;
  // With every account of a type in view, a marked transfer between them is not new money.
  const showsAllOfType = isTypeView && scopedAccounts.length === aggregateAccounts.length;
  const estimatedTotalReturn = hasUnmarkedTransfer(scopedTransactions)
    ? null
    : computeEstimatedTotalReturn({
        transactions: showsAllOfType ? excludeOwnTransfers(scopedTransactions) : scopedTransactions,
        currentValue: summary.totals.totalPortfolioDisplay,
        currency: displayCurrency,
        usdToCadRate: fxRate?.rate || null,
      });
  const brokerAllTimeReturnPct =
    targetAccount?.brokerAllTimeReturnPct !== null &&
    targetAccount?.brokerAllTimeReturnPct !== undefined &&
    Number.isFinite(Number(targetAccount.brokerAllTimeReturnPct))
      ? Number(targetAccount.brokerAllTimeReturnPct)
      : null;

  // One group plan account (added from its statements): its value today can be typed in from the
  // plan's app, and its latest gain is that less what went in (not final until the next statement)
  const planOfAccount =
    !isTypeView && scopedHoldings.length > 0 && scopedHoldings.every((h) => planFundOf(h))
      ? PLAN_ACCOUNTS.find((a) => String(scopedHoldings[0].ticker).startsWith(`${a.ticker}-`)) || null
      : null;
  const latestPlanGain = planOfAccount ? planLatestGain(scopedHoldings, contributionEntries || []) : null;
  const appValue = scopedHoldings.find((h) => h.appValue)?.appValue || null;
  const saveAppValue = async () => {
    const value = Number(String(valueDraft).replace(/[$,\s]/g, ''));
    if (!(value > 0)) {
      setValueError('Enter the value the plan’s app shows.');
      return;
    }
    setSavingValue(true);
    setValueError('');
    try {
      const res = await fetch('/api/holdings/plan-value', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan: planOfAccount.key,
          brokerage: targetAccount?.brokerageName,
          value,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update the value.');
      setEditingValue(false);
      refreshPages();
    } catch (err) {
      setValueError(err.message);
    } finally {
      setSavingValue(false);
    }
  };
  const allTimeHandAddedGain = planGainTotal(scopedHoldings);
  // For the range picked on the chart: its change in value less the money put in over it
  const handAddedGain = allTimeHandAddedGain && planRangeGain(allTimeHandAddedGain, chartRange);
  const fromCad = (cad) =>
    displayCurrency === 'USD' && fxRate?.rate ? cad / fxRate.rate : cad;

  const hasSideBySideContrib = Boolean(registeredType && accountContribution);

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
      title={isStockAccountView ? 'Recent activity' : 'Account activity'}
      subtitle={`${filteredActivity.length} ${activityFilter === 'ALL'
        ? 'recorded transactions'
        : `${ACTIVITY_FILTER_LABELS[activityFilter].toLowerCase()} transactions`
        }`}
      actions={
        <button
          type="button"
          className={styles.collapseToggleBtn}
          aria-expanded={!activityCollapsed}
          aria-label={`${activityCollapsed ? 'Expand' : 'Collapse'} account activity`}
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
            <ActivityFeed
              fxRate={fxRate}
              transactions={visibleActivity}
              accounts={accounts}
              hideBalances={hideBalances}
              showAccount={isTypeView}
            />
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

  const holdsOnlyCash =
    Boolean(targetAccount) &&
    getInvestedAccountIds(scopedHoldings).size === 0 &&
    (isBankAccountView || Number(targetAccount.cashBalance || 0) > 0);
  // Money in a savings account cannot buy investments, so it is not available to trade.
  const scopedInvestedIds = getInvestedAccountIds(scopedHoldings);
  const isSavingsView = isSavingsAccount(targetAccount, scopedInvestedIds);
  const savingsCash = targetAccount
    ? 0
    : scopedAccounts
        .filter((acct) => isSavingsAccount(acct, scopedInvestedIds))
        .reduce(
          (sum, acct) =>
            sum +
            (convertCurrency(
              Number(acct.cashBalance || 0),
              acct.currency || 'CAD',
              displayCurrency,
              fxRate?.rate || null
            ) ?? 0),
          0
        );
  const recentAccountTransactions = [...scopedTransactions]
    .sort((a, b) => String(b.transactionDate || '').localeCompare(String(a.transactionDate || '')))
    .slice(0, 4);
  const recentActivityHref = targetAccount
    ? `/transactions?accountId=${encodeURIComponent(targetAccount.id)}`
    : `/transactions?accountType=${encodeURIComponent(typeViewMatch || '')}`;
  // Sits near the top of both combined type pages and single account pages.
  // Savings accounts show it only when they are a TFSA.
  const showsContributions = isStockAccountView || registeredType === 'TFSA';
  const roomStatus = getRoomStatus(typeRoom);
  const contributionYear = typeRoom?.year ?? new Date().getFullYear();
  const contributedThisYear =
    shownContribution?.byYearMap?.[String(contributionYear)]?.contributions ?? 0;
  const stockContributionCard =
    showsContributions && ((registeredType && accountContribution) || pensionContribution) ? (
      <section className={styles.stockContributionCard} aria-labelledby="stock-contribution-title">
        <div className={styles.stockContributionHeader}>
          <h2 id="stock-contribution-title">{pensionView ? 'RPP' : registeredType} contributions</h2>
          <span>{contributionYear}</span>
        </div>
        <div className={styles.stockContributionValues}>
          <div>
            <span>Contributed this year</span>
            <strong className="tabular-nums">
              {maskOrFormat(contributedThisYear, displayCurrency)}
            </strong>
          </div>
          <div>
            <span>Total contributed so far</span>
            <strong className="tabular-nums">
              {maskOrFormat(shownContribution?.totalContributions || 0, displayCurrency)}
            </strong>
          </div>
          {registeredType === 'RESP' && (
            <div>
              <span>Grants received</span>
              <strong className={`${styles.gainPos} tabular-nums`}>
                {maskOrFormat(shownContribution?.totalGrants || 0, displayCurrency)}
              </strong>
            </div>
          )}
          {!(registeredType === 'RESP' && respBeneficiary.beneficiary) && !pensionView && (
          <div>
            <span>
              {registeredType === 'RESP'
                ? 'Grant target remaining'
                : typeRoom?.isEstimate
                  ? 'Room remaining (estimate)'
                  : 'Room remaining'}
            </span>
            {typeRoom?.remaining != null ? (
              <strong
                className={`${styles.roomValue} tabular-nums`}
                data-status={roomStatus}
              >
                {maskOrFormat(typeRoom.remaining, displayCurrency)}
              </strong>
            ) : (
              <strong>
                <Link href="/accounts?action=cra" className={styles.roomLink}>
                  Add contribution document
                </Link>
              </strong>
            )}
          </div>
          )}
        </div>
        {respAccountId && (
          <RespGrant
            year={contributionYear}
            byYear={respByYearCad.byYear}
            grants={respByYearCad.grants}
            format={maskCad}
            beneficiaryState={respBeneficiary}
            detailsOpen={grantDetailsOpen}
            onDetailsChange={setGrantDetailsOpen}
          />
        )}
        {contributedThisYear === 0 && (
          <p className={styles.noContribution}>
            No contributions made{' '}
            {!isTypeView
              ? 'to this account '
              : brokerFilter === 'ALL'
                ? ''
                : `at ${brokerFilter} `}
            for {contributionYear}.
          </p>
        )}
        {['over', 'full', 'low'].includes(roomStatus) &&
          // With the child's year of birth, the grant section says what is left, carry-forward included
          !(registeredType === 'RESP' && respBeneficiary.beneficiary && roomStatus !== 'over') && (
          <p className={styles.roomWarning} data-status={roomStatus} role="status">
            {roomStatus === 'over'
              ? `You are ${maskOrFormat(typeRoom.overContributed, displayCurrency)} over your ${typeRoom.isEstimate ? 'estimated ' : ''}${typeRoom.year} room. Don't add more, and check with the CRA.`
              : registeredType === 'RESP'
                ? roomStatus === 'full'
                  ? `You have put in enough for the ${typeRoom.year} grant of $500. With grant left unused from earlier years you can get up to $500 more: choose the child's year of birth to see it.`
                  : `You are close to the full grant for ${typeRoom.year}.`
                : roomStatus === 'full'
                ? `Your ${typeRoom.year} room is full. Don't add more.`
                : `Your ${typeRoom.year} room is almost full.`}
          </p>
        )}
        {contributionYears.length > 0 && (
          <div className={styles.stockContributionYears}>
            <h3>
              <button
                type="button"
                className={styles.stockContributionYearsToggle}
                aria-expanded={contributionYearsOpen}
                aria-controls="stock-contribution-years"
                onClick={() => setContributionYearsOpen((open) => !open)}
              >
                <span id="stock-contribution-years-title">Contributions by year</span>
                {contributionYearsOpen ? (
                  <ChevronUp size={16} aria-hidden="true" />
                ) : (
                  <ChevronDown size={16} aria-hidden="true" />
                )}
              </button>
            </h3>
            <ul
              id="stock-contribution-years"
              hidden={!contributionYearsOpen}
              className={styles.contribYearList}
              aria-labelledby="stock-contribution-years-title"
            >
              {contributionYears.map((yr) => (
                <li key={yr.year} className={styles.contribYearRow}>
                  <span className={`${styles.contribYearLabel} tabular-nums`}>{yr.year}</span>
                  <div className={styles.contribBarTrack} aria-hidden="true">
                    <div
                      className={styles.contribBarFill}
                      style={{ width: `${yr.barPct}%` }}
                    />
                  </div>
                  <div className={`${styles.contribYearRight} tabular-nums`}>
                    <span className={styles.contribYearAmt}>
                      {maskOrFormat(yr.contributions, displayCurrency)}
                    </span>
                    {yr.grants > 0 && <span className={styles.wsRowSub}>put in,</span>}
                    {yr.withdrawals > 0 && (
                      <span className={styles.wsRowSub}>
                        · Out {maskOrFormat(yr.withdrawals, displayCurrency)}
                      </span>
                    )}
                    {yr.grants > 0 && (
                      <span className={`${styles.wsRowSub} ${styles.gainPos}`}>
                        +{maskOrFormat(yr.grants, displayCurrency)} grant
                      </span>
                    )}
                  </div>
                  {(yr.from.length > 0 || yr.rest !== 0) && (
                    <div
                      className={styles.contribSources}
                      role="group"
                      aria-label={`Accounts contributed to for ${yr.year}`}
                    >
                      {yr.from.map((source) => (
                        <Link
                          key={source.accountId}
                          href={`/accounts/${encodeURIComponent(source.accountId)}`}
                          className={styles.contribSource}
                        >
                          <span>
                            {brokerageLabel(source.brokerageName)} · {source.label}
                          </span>
                          <span className="tabular-nums">
                            {maskOrFormat(source.amount, displayCurrency)}
                          </span>
                        </Link>
                      ))}
                      {yr.rest !== 0 &&
                        yr.restParts?.map((part) => (
                          <div key={part.key} className={styles.contribSource}>
                            <span>
                              {part.brokerageName
                                ? `${brokerageLabel(part.brokerageName)} · ${part.spousal ? 'Spousal RRSP' : registeredType}`
                                : 'Added by hand'}
                            </span>
                            <span className="tabular-nums">
                              {maskOrFormat(part.amount, displayCurrency)}
                            </span>
                          </div>
                        ))}
                      {yr.rest !== 0 && !yr.restParts && (
                        <div className={styles.contribSource}>
                          <span>
                            {yr.sourceMode === 'cra' || yr.sourceMode === 'verified'
                              ? 'Difference from the CRA total'
                              : 'Added by hand or from a document'}
                          </span>
                          <span className="tabular-nums">
                            {yr.rest < 0 ? '-' : ''}
                            {maskOrFormat(Math.abs(yr.rest), displayCurrency)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className={styles.stockContributionFootnote}>
          {pensionView
            ? 'What went into the plan, as saved from receipts or the plan’s app, your employer’s part included. Your employer’s part builds your pension but is not yours to deduct.'
            : !isTypeView
            ? `Contributions to this account only. Room covers all your ${registeredType} accounts.`
            : brokerFilter === 'ALL'
              ? `Combined across all ${registeredType} accounts and brokerages`
              : `Contributions at ${brokerFilter} only. Room covers all your brokerages.`}
        </p>
      </section>
    ) : null;

  const periodDividends = dividendsForPeriod(dividends, dividendPeriod);
  const dividendsCard = isStockAccountView ? (
    <section className={styles.dividendsCard} aria-labelledby="account-dividends-title">
      <h2 className="sr-only" id="account-dividends-title">
        Dividends
      </h2>
      <DividendsHeading
        analytics={dividends}
        period={dividendPeriod}
        onChange={setDividendPeriod}
        linked
      />
      <div className={`${styles.dividendsTotal} tabular-nums`}>
        {maskOrFormat(periodDividends.total, displayCurrency)} <span>{displayCurrency}</span>
      </div>
      {dividends.payouts.length > 0 ? (
        <>
          <DividendBreakdown
            symbols={periodDividends.payers}
            max={5}
            formatAmount={(value) => maskOrFormat(value, displayCurrency)}
          />
          <p className={`${styles.stockContributionFootnote} tabular-nums`}>
            {dividendPeriod === 'ALL'
              ? `${maskOrFormat(dividends.totals.totalEarnedYtd, displayCurrency)} earned in ${
                  dividends.currentYear
                }${
                  dividends.totals.expectedNextYear > 0
                    ? ` · ${maskOrFormat(
                        dividends.totals.expectedNextYear,
                        displayCurrency
                      )} expected in ${dividends.nextYear}`
                    : ''
                }`
              : dividendPeriod === EXPECTED_PERIOD
                ? 'Estimate from the last 12 months'
                : formatPayoutCount(periodDividends.payouts.length)}
            {isTypeView && scopedAccounts.length > 1
              ? ` · Combined across the ${scopedAccounts.length} accounts shown`
              : ''}
          </p>
        </>
      ) : (
        <p className={styles.stockContributionFootnote}>No dividends recorded yet</p>
      )}
    </section>
  ) : null;

  const recentAccountActivityCard = (
    <Card
      title={
        <Link
          href={recentActivityHref}
          className={styles.stockCardTitle}
        >
          Recent activity
          <ChevronRight size={16} aria-hidden="true" />
        </Link>
      }
    >
      {recentAccountTransactions.length === 0 ? (
        <p className={styles.mutedMeta}>{isTypeView ? 'No recent activity for these accounts.' : 'No recent activity for this account.'}</p>
      ) : (
        <ActivityFeed
          fxRate={fxRate}
          transactions={recentAccountTransactions}
          accounts={accounts}
          hideBalances={hideBalances}
        />
      )}
    </Card>
  );

  const renderStockRecurringCard = (group, showAllPatterns = false) => {
    const visibleItems = showAllPatterns ? group.items : group.items.slice(0, 1);
    return (
      <Link
        key={group.id}
        href={`/positions/${encodeURIComponent(group.ticker)}`}
        className={styles.stockRecurringCard}
      >
        <div className={styles.stockRecurringTop}>
          <strong>{group.symbol}</strong>
          <InstrumentLogo
            symbol={group.ticker}
            securityName={group.symbol}
            size={30}
          />
        </div>
        <div className={styles.stockRecurringBottom}>
          <div className={styles.stockRecurringPatterns}>
            {visibleItems.map((item) => {
              const estimatedDate = formatEstimatedNextRecurringDate(item);
              return (
                <div className={styles.stockRecurringDetails} key={item.id}>
                  <span>
                    {estimatedDate
                      ? `Est. ${estimatedDate} · ${item.cadence}`
                      : `Last buy ${formatRecurringDate(item.lastDate)} · ${item.cadence}`}
                  </span>
                  <strong className="tabular-nums">
                    {maskOrFormat(
                      showAllPatterns ? item.typicalAmount : group.displayAmount ?? item.typicalAmount,
                      item.currency
                    )}
                  </strong>
                </div>
              );
            })}
          </div>
        </div>
      </Link>
    );
  };

  // Crypto also trades at weekends, so shares decide which day it is when there are any.
  const changeDays = (onlyShares) =>
    sortedStockHoldings
      .filter((h) => h.dayOfChange && !(onlyShares && String(h.assetType).toLowerCase() === 'crypto'))
      .map((h) => h.dayOfChange)
      .sort();
  const accountDayName = marketDayName(changeDays(true).at(-1) || changeDays(false).at(-1));
  const stockSortLabels = {
    today: accountDayName,
    marketValue: 'Market value',
    return: 'All time',
  };
  const nextStockSort = {
    today: 'marketValue',
    marketValue: 'return',
    return: 'today',
  };
  const holdingTotals = [
    [accountDayName, sumReturns(sortedStockHoldings, (holding) => holding.dayChangeDisplay)],
    [
      'All time',
      sumReturns(
        sortedStockHoldings,
        (holding) => holding.estimatedTotalReturn?.totalReturnValue ?? null
      ),
    ],
  ].filter(([, total]) => total !== null);
  const emptyHoldings = (
    <EmptyState
      title={isTypeView ? 'No holdings in these accounts' : 'No holdings in this account'}
      description={
        Number(summary.totals.totalCashDisplay || 0) > 0
          ? `Holds ${maskOrFormat(summary.totals.totalCashDisplay, displayCurrency)} in cash.`
          : 'No equity, ETF, or crypto positions are currently held here.'
      }
    />
  );
  const holdingsList = (
    <div className={`${styles.holdingsCardList} ${isStockAccountView ? styles.stockHoldingsList : ''}`}>
      {(isStockAccountView ? sortedStockHoldings : summary.holdings).map((holding) => (
          <PositionLink
            key={holding.id}
            ticker={holding.ticker}
            className={`${styles.holdingItem} ${
              isStockAccountView ? styles.stockHoldingItem : ''
            }`}
          >
            <div className={styles.holdingLeft}>
              <InstrumentLogo
                symbol={holding.ticker}
                assetType={holding.assetType}
                securityName={holding.securityName}
                size={isStockAccountView ? 36 : 38}
                className={styles.symbolAvatar}
              />
              <div>
                <div className={styles.holdingSymbol} title={holding.securityName || holding.ticker}>
                  <span>
                    {planFundOf(holding)
                      ? planFundOf(holding).name
                      : isStockAccountView
                        ? String(holding.ticker || '').toUpperCase()
                        : formatSymbol(holding.ticker)}
                  </span>
                  {!isStockAccountView && (
                    <Badge tone="neutral">
                      {inView(1, holding.currency, displayCurrency, fxRate?.rate).currency || holding.currency}
                    </Badge>
                  )}
                </div>
                <div className={`${styles.wsRowSub} tabular-nums`}>
                  {planFundOf(holding)
                    ? fundLine(holding)
                    : `${formatQuantity(holding.quantity)} shares`}
                  {isTypeView && holding.brokerageName ? ` · ${brokerageLabel(holding.brokerageName)}` : ''}
                  {!isStockAccountView && holding.costBasisReliable && holding.averageCost !== null
                    ? ` · Avg ${formatCurrency(holding.averageCost, holding.currency)}`
                    : ''}
                </div>
                {holding.assetMix?.length > 0 && (
                  <div className={styles.wsRowSub}>Mix: {assetMixText(holding.assetMix)}</div>
                )}
                {planGainLine(
                  scopedHoldings.filter((h) => h.accountId === holding.accountId),
                  displayCurrency,
                  fxRate?.rate
                ) && (
                  <div className={styles.wsRowSub}>
                    {planGainLine(
                  scopedHoldings.filter((h) => h.accountId === holding.accountId),
                  displayCurrency,
                  fxRate?.rate
                )}
                  </div>
                )}
              </div>
            </div>

            <div className={styles.holdingRight}>
              <span className={`${styles.wsRowValue} tabular-nums`}>
                {maskOrFormat(holding.marketValueDisplay, displayCurrency)}
                {isStockAccountView ? ` ${displayCurrency}` : ''}
              </span>
              {isStockAccountView ? (
                <>
                  {holding.dayChangeDisplay !== null && (
                    <ReturnLine
                      label={marketDayName(holding.dayOfChange)}
                      value={holding.dayChangeDisplay}
                      pct={holding.dayChangePct}
                      currency={displayCurrency}
                      hideBalances={hideBalances}
                    />
                  )}
                  {holding.estimatedTotalReturn !== null && (
                    <ReturnLine
                      label="All time"
                      value={holding.estimatedTotalReturn.totalReturnValue}
                      pct={holding.estimatedTotalReturn.totalReturnPct}
                      currency={displayCurrency}
                      hideBalances={hideBalances}
                    />
                  )}
                </>
              ) : holding.costBasisReliable && holding.unrealizedGainNative !== null && !hideBalances ? (
                <span
                  className={`${holding.unrealizedGainNative >= 0 ? styles.gainPos : styles.gainNeg} tabular-nums`}
                >
                  {formatSignedCurrency(holding.unrealizedGainNative, holding.currency)}
                  {holding.unrealizedGainPct !== null
                    ? ` (${formatPercent(holding.unrealizedGainPct, {
                        signed: true,
                        decimals: 2,
                      })})`
                    : ''}
                </span>
              ) : (
                <span className={styles.wsRowSub}>
                  {holding.currentPrice !== null
                    ? `@ ${formatCurrency(holding.currentPrice, holding.currency)}`
                    : ''}
                </span>
              )}
            </div>
          </PositionLink>
        ))}
    </div>
  );
  const holdingsListContent =
    !holdingsCollapsed && (summary.holdings.length === 0 ? emptyHoldings : holdingsList);

  return (
    <div
      className={`${styles.page} ${isCompactAccountView ? styles.stockAccountPage : ''}`}
    >
      {/* Top Breadcrumb & Currency Bar */}
      {isCompactAccountView && (
        <header className={styles.stockAccountHeader}>
          <button
            type="button"
            className={styles.stockBackLink}
            aria-label="Go back"
            onClick={() => {
              if (window.history.length > 1) {
                router.back();
              } else {
                router.push('/accounts');
              }
            }}
          >
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
          <div
            className={styles.stockAccountPicker}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) {
                setStockAccountPickerOpen(false);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setStockAccountPickerOpen(false);
            }}
          >
            <button
              type="button"
              className={styles.stockAccountPickerButton}
              aria-haspopup="menu"
              aria-expanded={stockAccountPickerOpen}
              onClick={() => setStockAccountPickerOpen((open) => !open)}
            >
              <h1 className={styles.stockAccountHeading}>
                {isTypeView
                  ? `${typeViewMatch} accounts`
                  : isStockAccountView
                  ? getAccountPageDisplayName(displayTargetAccount)
                  : `${cleanAccountTitle(displayTargetAccount)}${
                      displayTargetAccount.brokerageName
                        ? ` - ${brokerageLabel(displayTargetAccount.brokerageName)}`
                        : ''
                    }`}
              </h1>
              <ChevronDown size={18} aria-hidden="true" />
            </button>
            {stockAccountPickerOpen && (
              <div className={styles.stockAccountPickerMenu} role="menu" aria-label="Select account">
                {accounts.map((account) => (
                  <Link
                    key={account.id}
                    href={`/accounts/${encodeURIComponent(account.id)}`}
                    className={styles.stockAccountPickerItem}
                    role="menuitem"
                    aria-current={account.id === displayTargetAccount?.id ? 'page' : undefined}
                    onClick={() => setStockAccountPickerOpen(false)}
                  >
                    <span>{getAccountPageDisplayName(account)}</span>
                    <small>{brokerageLabel(account.brokerageName) || account.currency}</small>
                  </Link>
                ))}
              </div>
            )}
          </div>
          <div className={styles.stockAccountActions}>
            {documentsBroker && (
              <button
                type="button"
                className={styles.stockAllocationButton}
                aria-label="Statements & documents"
                title="Statements & documents"
                onClick={() => setDocumentsOpen(true)}
              >
                <FileText size={20} aria-hidden="true" />
              </button>
            )}
            {isStockAccountView && (
              <button
                type="button"
                className={styles.stockAllocationButton}
                aria-label="Asset allocation"
                title="Asset allocation"
                onClick={() => setAllocationOpen(true)}
              >
                <PieChart size={20} aria-hidden="true" />
              </button>
            )}
            {respAccountId && (
              <button
                type="button"
                className={styles.stockSettingsButton}
                aria-label="RESP grant details"
                title="RESP grant details"
                onClick={() => setGrantDetailsOpen(true)}
              >
                <GraduationCap size={20} aria-hidden="true" />
              </button>
            )}
            {isTypeView ? (
              <button
                type="button"
                className={styles.stockSettingsButton}
                aria-label={hideBalances ? 'Show balances' : 'Hide balances'}
                title={hideBalances ? 'Show balances' : 'Hide balances'}
                onClick={toggleHideBalances}
              >
                {hideBalances ? (
                  <Eye size={20} aria-hidden="true" />
                ) : (
                  <EyeOff size={20} aria-hidden="true" />
                )}
              </button>
            ) : (
              <button
                type="button"
                className={styles.stockSettingsButton}
                aria-label="Account details"
                title="Account details"
                onClick={() => setAccountDetailsOpen(true)}
              >
                <Settings size={20} aria-hidden="true" />
              </button>
            )}
          </div>
        </header>
      )}
      {!isCompactAccountView && <header className={styles.navBar}>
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

        {!currencyInRow && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <CurrencySwitch value={displayCurrency} onChange={setDisplayCurrency} />
          </div>
        )}
      </header>}

      {/* Account summary */}
      {isTypeView && (
        <BrokerageTabs
          brokerages={brokerOptions}
          value={brokerFilter}
          onChange={setBrokerFilter}
          end={currencyInRow ? <CurrencySwitch value={displayCurrency} onChange={setDisplayCurrency} /> : null}
        />
      )}

      <section className={isCompactAccountView ? styles.stockHero : styles.hero}>
        {!isCompactAccountView && <div className={styles.heroMeta}>
          {isTypeView ? (
            <span className={styles.heroEyebrow}>
              Registered Accounts - {scopedAccounts.length}{' '}
              {scopedAccounts.length === 1 ? 'account' : 'accounts'}
            </span>
          ) : (
            <>
              <span className={styles.heroBrokerage}>
                {brokerageLabel(displayTargetAccount.brokerageName)}
              </span>
              <span className={styles.heroAccountMeta}>
                {displayTargetAccount.currency} account
              </span>
            </>
          )}
          {!isTypeView && editingNickname ? (
            <form className={styles.heroRenameForm} onSubmit={handleSaveAccountNickname}>
              <input
                type="text"
                className={styles.heroRenameInput}
                aria-label="Account nickname"
                placeholder={getAccountDisplayName({
                  ...displayTargetAccount,
                  nickname: null,
                  accountName:
                    displayTargetAccount.rawAccountName || displayTargetAccount.accountName,
                })}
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
                {isTypeView
                  ? `${typeViewMatch} Accounts`
                  : cleanAccountTitle(displayTargetAccount)}
              </h1>
              {!isTypeView && displayTargetAccount && (
                <button
                  type="button"
                  className={styles.renameIconBtn}
                  aria-label="Rename account"
                  title="Set account nickname"
                  onClick={() => {
                    setNicknameDraft(getAccountPageDisplayName(displayTargetAccount));
                    setEditingNickname(true);
                  }}
                >
                  <Pencil size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>}

        {isCompactAccountView ? (
          <div className={styles.stockHeroBalance}>
            <div
              className={`${styles.stockHeroBalanceRow} ${
                isBankAccountView ? styles.bankHeroBalanceRow : ''
              }`}
            >
              <div
                className={`${styles.stockHeroAmountRow} ${
                  isBankAccountView ? styles.bankHeroAmountRow : ''
                }`}
              >
                <span className={`${styles.stockHeroAmount} tabular-nums`}>
                  {maskOrFormat(heroTotalDisplay, displayCurrency)}
                </span>
                <span className={styles.stockHeroCurrency}>{displayCurrency}</span>
              </div>
              <div className={styles.stockCurrencySwitch} role="group" aria-label="Display currency">
                {['CAD', 'USD'].map((currency) => (
                  <button
                    key={currency}
                    type="button"
                    className={`${styles.stockCurrencyButton} ${
                      displayCurrency === currency ? styles.stockCurrencyButtonActive : ''
                    }`}
                    onClick={() => setDisplayCurrency(currency)}
                  >
                    {currency}
                  </button>
                ))}
              </div>
            </div>
            {isStockAccountView && !hideBalances && brokerAllTimeReturnPct !== null && (
              <div
                className={`${styles.stockHeroReturn} ${
                  brokerAllTimeReturnPct >= 0 ? styles.gainPos : styles.gainNeg
                }`}
              >
                {brokerageLabel(targetAccount?.brokerageName) || 'Broker'} all-time return:{' '}
                {formatPercent(brokerAllTimeReturnPct, { signed: true, decimals: 2 })}
              </div>
            )}
            {isStockAccountView &&
              !hideBalances &&
              brokerAllTimeReturnPct === null &&
              estimatedTotalReturn !== null && (
                <div
                  className={`${styles.stockHeroReturn} ${
                    estimatedTotalReturn.totalReturnValue >= 0
                      ? styles.gainPos
                      : styles.gainNeg
                  }`}
                  title="Calculated from current account value minus synced net external flows, including transfers and grants; the percentage divides that result by net external flows."
                >
                  {formatSignedCurrency(
                    estimatedTotalReturn.totalReturnValue,
                    displayCurrency
                  )}{' '}
                  ({formatPercent(estimatedTotalReturn.totalReturnPct, {
                    signed: true,
                    decimals: 2,
                  })}
                  ) <span className={styles.heroReturnLabel}>all time</span>
                </div>
              )}
            {isStockAccountView && !hideBalances && handAddedGain && (
              <div
                className={`${styles.stockHeroReturn} ${
                  handAddedGain.gain >= 0 ? styles.gainPos : styles.gainNeg
                }`}
                title="From the plan statements: the gain since the first contribution, estimated from each plan's own rate of return until every statement is in. The rest of the value is money put in."
              >
                {formatSignedCurrency(fromCad(handAddedGain.gain), displayCurrency)}
                {!handAddedGain.timeframe && handAddedGain.rateText
                  ? ` (${handAddedGain.rateText})`
                  : handAddedGain.pct !== null
                    ? ` (${formatPercent(handAddedGain.pct, { signed: true, decimals: 2 })})`
                    : ''}{' '}
                <span className={styles.heroReturnLabel}>
                  gain{handAddedGain.timeframe ? ` in ${handAddedGain.timeframe}` : ''}
                  {handAddedGain.approximate ? ' (approx.)' : ''} ·{' '}
                  {formatCurrency(fromCad(handAddedGain.putIn), displayCurrency)} put in
                  {handAddedGain.oneYear !== null
                    ? ` · ${formatPercent(handAddedGain.oneYear, { signed: true, decimals: 1 })} in 1 year`
                    : ''}
                </span>
              </div>
            )}
            {isStockAccountView && !hideBalances && latestPlanGain && (
              <div
                className={`${styles.stockHeroReturn} ${
                  latestPlanGain.gain >= 0 ? styles.gainPos : styles.gainNeg
                }`}
                title="The value from the plan's app less what went in, from your receipts and screenshots. Not final until the next statement."
              >
                Latest: {formatSignedCurrency(fromCad(latestPlanGain.gain), displayCurrency)} (
                {formatPercent(latestPlanGain.pct, { signed: true, decimals: 2 })}){' '}
                <span className={styles.heroReturnLabel}>
                  · {formatCurrency(fromCad(latestPlanGain.putIn), displayCurrency)} put in · value of{' '}
                  {statementDate(latestPlanGain.asOf)} from the plan’s app, not final until the next statement
                </span>
              </div>
            )}
            {isStockAccountView && planOfAccount && (
              <div className={styles.heroReturnLabel}>
                {appValue && !latestPlanGain
                  ? `Value of ${statementDate(appValue.asOf)} from the plan’s app, not final until the next statement · `
                  : ''}
                {editingValue ? (
                  <span>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label="Value today, from the plan’s app"
                      placeholder="Value today"
                      value={valueDraft}
                      onChange={(e) => setValueDraft(e.target.value)}
                      disabled={savingValue}
                    />{' '}
                    <button type="button" onClick={saveAppValue} disabled={savingValue}>
                      {savingValue ? 'Saving…' : 'Save'}
                    </button>{' '}
                    <button type="button" onClick={() => setEditingValue(false)} disabled={savingValue}>
                      Cancel
                    </button>
                    {valueError && <span role="alert"> {valueError}</span>}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setValueDraft('');
                      setValueError('');
                      setEditingValue(true);
                    }}
                  >
                    Update value from the plan’s app
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className={styles.heroValueBlock}>
            <span className={styles.heroAmountLabel}>
              {isTypeView ? 'Total account value' : 'Account value'}
            </span>
            <div className={styles.heroAmountRow}>
              <span className={`${styles.heroAmount} tabular-nums`}>
                {maskOrFormat(heroTotalDisplay, displayCurrency)}
              </span>
              <button
                type="button"
                className={styles.privacyBtn}
                onClick={toggleHideBalances}
                aria-label={hideBalances ? 'Show balances' : 'Hide balances'}
              >
                {hideBalances ? <Eye size={20} /> : <EyeOff size={20} />}
              </button>
              {respAccountId && (
                <button
                  type="button"
                  className={styles.privacyBtn}
                  onClick={() => setGrantDetailsOpen(true)}
                  aria-label="RESP grant details"
                  title="RESP grant details"
                >
                  <GraduationCap size={20} />
                </button>
              )}
            </div>
          </div>
        )}

        {!isCompactAccountView && (
          <div className={styles.heroSubStats}>
            {gainVal !== null && !hideBalances && (
              <span
                className={`${gainVal >= 0 ? styles.gainPos : styles.gainNeg
                  } tabular-nums`}
              >
                {gainVal < 0 ? 'Loss' : 'Gain'} on what you hold now: {formatSignedCurrency(gainVal, displayCurrency)}
                {gainPct !== null
                  ? ` (${formatPercent(gainPct, { signed: true, decimals: 2 })})`
                  : ''}
              </span>
            )}
            {!isCompactAccountView && (
              <span className={`${styles.cashPill} tabular-nums`}>
                Cash:{' '}
                {maskOrFormat(
                  targetAccount ? targetAccount.cashBalance : summary.totals.totalCashDisplay,
                  targetAccount ? targetAccount.currency : displayCurrency
                )}
              </span>
            )}
          </div>
        )}
      </section>

      {!isCompactAccountView && (
        <div className={styles.viewTabs} ref={swipeTabsRef} role="tablist" aria-label="Account sections">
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

      {!isBankAccountView &&
        (activeTab === 'overview' || isStockAccountView) && (
        isCompactAccountView ? (
          <div className={`${styles.chartsRow} ${styles.stockChartsRow}`}>
            <div className={styles.stockChartSlot}>
              <PerformanceAreaChart
                snapshots={scopedSnapshots}
                transactions={scopedTransactions}
                fxRate={fxRate}
                currency={displayCurrency}
                isSample={isSample}
                variant="account"
                onOpenAllocation={() => setAllocationOpen(true)}
                onRangeChange={onChartRange}
              />
            </div>
          </div>
        ) : (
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
              byBrokerage={summary.allocations.byBrokerage}
              byCurrency={summary.allocations.byCurrency}
              bySector={sectorAllocation}
              currency={displayCurrency}
              assetLabel="By Holding"
            />
          </div>
        )
      )}

      {isStockAccountView && (
        <Card
          title="Available to trade"
          className={styles.stockAvailableCard}
        >
          <div className={styles.stockAvailableRow}>
            {(() => {
              const converted = targetAccount
                ? convertCurrency(
                    Number(targetAccount.cashBalance || 0),
                    targetAccount.currency || 'CAD',
                    displayCurrency,
                    fxRate?.rate || null
                  )
                : summary.totals.totalCashDisplay === null
                  ? null
                  : Math.max(0, summary.totals.totalCashDisplay - savingsCash);
              const useNative = converted === null && targetAccount;
              const currency = useNative ? targetAccount.currency : displayCurrency;
              return (
                <>
                  <span className={styles.stockAvailableValue}>
                    {maskOrFormat(useNative ? targetAccount.cashBalance : converted, currency)}
                  </span>
                  <span className={styles.stockAvailableCurrency}>{currency}</span>
                </>
              );
            })()}
          </div>
          {savingsCash >= 0.01 && (
            <p className={`${styles.stockContributionFootnote} tabular-nums`}>
              Does not include {maskOrFormat(savingsCash, displayCurrency)} in savings
            </p>
          )}
        </Card>
      )}

      {holdsOnlyCash && (
        <InterestCard account={targetAccount} transactions={scopedTransactions} fxRate={fxRate} />
      )}
      {stockContributionCard}
      {dividendsCard}

      {activeTab === 'overview' && isTypeView && scopedAccounts.length > 0 && (
        <section aria-label={`${typeViewMatch} accounts`} className={styles.listSection}>
          <div className={styles.sectionHeadingRow}>
            <h2 className={styles.sectionHeading}>
              Accounts ({scopedAccounts.length})
            </h2>
            <div className={styles.accountsSectionActions}>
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
                        {brokerageLabel(acct.brokerageName)} · {acct.currency}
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
                  {isStockAccountView && (
                    <div className={`${styles.wsRowSub} tabular-nums`}>
                      Dividends so far:{' '}
                      {maskOrFormat(dividends.byAccountId.get(acct.id) || 0, displayCurrency)}
                    </div>
                  )}
                </Link>
              ))}
            </div>
          )}
        </section>
      )}

      {(activeTab === 'overview' || isStockAccountView) &&
        !isBankAccountView && (
      <div
        className={
          isStockAccountView
            ? `${styles.contribHoldingsGrid} ${styles.stockContributionHoldingsGrid}`
            : hasSideBySideContrib
              ? styles.contribHoldingsGrid
              : undefined
        }
      >
        {!isStockAccountView && (
          <div className={hasSideBySideContrib ? styles.contribLeftCol : undefined}>
            {/* Registered Account Contributions (TFSA, FHSA, RRSP, RESP) */}
            {registeredType && accountContribution && (
              <Card
                title={`${registeredType} Contributions`}
                subtitle={
                  registeredType === 'RRSP'
                    ? `All RRSP accounts · first 60 days may count toward the prior tax year · ${displayCurrency}`
                    : `All ${registeredType} accounts across brokerages · ${displayCurrency}`
                }
                actions={
                  accountCashflows.length > 0 && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setReviewOpen((open) => !open)}
                    >
                      {reviewOpen ? 'Hide transfers' : `Review Transfers (${accountCashflows.length})`}
                    </Button>
                  )
                }
              >
                <div className={styles.contribKpiRow}>
                  <div className={styles.contribKpi}>
                    <span className={styles.contribKpiLabel}>All-time (this account)</span>
                    <span className={`${styles.contribKpiVal} tabular-nums`}>
                      {maskOrFormat(accountContribution.totalContributions, displayCurrency)}
                    </span>
                  </div>

                  {(() => {
                    const currYear = String(typeRoom?.year ?? new Date().getFullYear());
                    const currAmt =
                      typeRoom?.contributed ??
                      typeContribution?.byYearMap?.[currYear]?.contributions ??
                      0;
                    return (
                      <div className={styles.contribKpi}>
                        <span className={styles.contribKpiLabel}>
                          {currYear} across all {registeredType} accounts
                        </span>
                        <span className={`${styles.contribKpiVal} tabular-nums`}>
                          {maskOrFormat(currAmt, displayCurrency)}
                        </span>
                      </div>
                    );
                  })()}

                  {typeRoom?.limit != null && !(registeredType === 'RESP' && respBeneficiary.beneficiary) && (
                    <>
                      <div className={styles.contribKpi}>
                        <span className={styles.contribKpiLabel}>
                          {registeredType === 'RESP'
                            ? 'Grant target'
                            : `${typeRoom.year} ${typeRoom.isEstimate ? 'estimated room' : 'room limit'}`}
                        </span>
                        <span className={`${styles.contribKpiVal} tabular-nums`}>
                          {maskOrFormat(typeRoom.limit, displayCurrency)}
                        </span>
                      </div>
                      <div className={styles.contribKpi}>
                        <span className={styles.contribKpiLabel}>
                          {registeredType === 'RESP'
                            ? 'Grant remaining'
                            : `${typeRoom.year} ${typeRoom.isEstimate ? 'estimated remaining' : 'available'}`}
                        </span>
                        <span className={`${styles.contribKpiVal} ${styles.gainPos} tabular-nums`}>
                          {maskOrFormat(typeRoom.remaining, displayCurrency)}
                        </span>
                      </div>
                    </>
                  )}

                  {accountContribution.totalWithdrawals > 0 && (
                    <div className={styles.contribKpi}>
                      <span className={styles.contribKpiLabel}>Net contributed</span>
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
                      <span className={styles.contribKpiLabel}>Excluded transfers</span>
                      <span className={`${styles.contribKpiVal} tabular-nums`}>
                        {maskOrFormat(accountContribution.totalTransfers, displayCurrency)}
                      </span>
                      <span className={styles.wsRowSub}>Account-to-account moves</span>
                    </div>
                  )}

                  {/* An RESP always shows the grants received so far, $0 included. */}
                  {(registeredType === 'RESP' || accountContribution.totalGrants > 0) && (
                    <div className={styles.contribKpi}>
                      <span className={styles.contribKpiLabel}>Grants received</span>
                      <span className={`${styles.contribKpiVal} ${styles.gainPos} tabular-nums`}>
                        +{maskOrFormat(accountContribution.totalGrants, displayCurrency)}
                      </span>
                    </div>
                  )}
                </div>

                {respAccountId && (
                  <RespGrant
                    year={typeRoom?.year || new Date().getFullYear()}
                    byYear={respByYearCad.byYear}
            grants={respByYearCad.grants}
                    format={maskCad}
                    beneficiaryState={respBeneficiary}
                    detailsOpen={grantDetailsOpen}
                    onDetailsChange={setGrantDetailsOpen}
                  />
                )}

                {typeRoom?.note && !(respAccountId && respBeneficiary.beneficiary) && (
                  <p className={`${styles.wsRowSub} ${styles.stockContributionNote}`}>
                    {typeRoom.note}
                  </p>
                )}

                {!typeContribution?.byYear?.length ? (
                  <p className={styles.wsRowSub}>
                    No contributions recorded for any {registeredType} accounts yet.
                  </p>
                ) : (
                  <div className={styles.contribYearList}>
                    {(() => {
                      const maxYr = typeContribution.byYear.reduce(
                        (m, r) => (r.contributions > m ? r.contributions : m),
                        0
                      );
                      return typeContribution.byYear.map((yr) => (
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
                            {yr.grants > 0 && <span className={styles.wsRowSub}>put in,</span>}
                            {yr.withdrawals > 0 && (
                              <span className={styles.wsRowSub}>
                                · Out {maskOrFormat(yr.withdrawals, displayCurrency)}
                              </span>
                            )}
                            {yr.grants > 0 && (
                              <span className={styles.gainPos}>
                                +{maskOrFormat(yr.grants, displayCurrency)} grant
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
                                {item.kind === 'grant' && item.year !== item.transactionDate.slice(0, 4) && (
                                  <span className={styles.wsRowSub}> (for {item.year})</span>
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

        <div className={hasSideBySideContrib ? styles.contribLeftCol : undefined}>
          {isStockAccountView ? (
            <section className={styles.stockHoldingsSection} aria-labelledby="stock-holdings-title">
              <div className={styles.stockSectionHeading}>
                <h2 id="stock-holdings-title">Holdings</h2>
                <button
                  type="button"
                  className={styles.stockSortPill}
                  aria-label={`Sort holdings by ${stockSortLabels[stockHoldingSort]}. Change sort order.`}
                  onClick={() => setStockHoldingSort(nextStockSort[stockHoldingSort])}
                >
                  {stockSortLabels[stockHoldingSort]}
                  <ArrowUpDown size={15} aria-hidden="true" />
                </button>
              </div>
              {sortedStockHoldings.length > 1 && holdingTotals.length > 0 && (
                <div className={styles.holdingTotals} role="group" aria-label="Holdings returns">
                  {holdingTotals.map(([label, total]) => (
                    <ReturnLine
                      key={label}
                      label={label}
                      value={total.value}
                      pct={total.pct}
                      currency={displayCurrency}
                      hideBalances={hideBalances}
                      note={
                        total.count < sortedStockHoldings.length
                          ? ` on ${total.count} of ${sortedStockHoldings.length}`
                          : ''
                      }
                    />
                  ))}
                </div>
              )}
              {holdingTotals.some(([label]) => label === 'All time') && (
                <p className={styles.returnNote}>
                  All time here covers the shares you hold now, without dividends or past sales.
                </p>
              )}
              {quoteError && (
                <p className={styles.stockQuoteNotice} role="status">
                  {quoteError}
                </p>
              )}
              {holdingsListContent}
            </section>
          ) : (
            <Card
              title={`Holdings (${summary.holdings.length})`}
              subtitle={
                Number(summary.totals.totalCashDisplay || 0) > 0
                  ? `+ ${maskOrFormat(summary.totals.totalCashDisplay, displayCurrency)} uninvested cash`
                  : `${summary.holdings.length} positions across ${scopedAccounts.length} ${
                      scopedAccounts.length === 1 ? 'account' : 'accounts'
                    }`
              }
              actions={
                <button
                  type="button"
                  className={styles.collapseToggleBtn}
                  aria-expanded={!holdingsCollapsed}
                  aria-label={`${holdingsCollapsed ? 'Expand' : 'Collapse'} holdings`}
                  title={holdingsCollapsed ? 'Expand' : 'Collapse'}
                  onClick={() => setHoldingsCollapsed((collapsed) => !collapsed)}
                >
                  {holdingsCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                </button>
              }
            >
              {holdingsListContent}
            </Card>
          )}
        {hasSideBySideContrib && !isStockAccountView && activityCard}
      </div>
      </div>
      )}

      {!isCompactAccountView && activeTab === 'holdings' && (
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
                <PositionLink
                  key={`tab-h-${h.id}`}
                  ticker={h.ticker}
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
                        <span>{planFundOf(h) ? planFundOf(h).name : formatSymbol(h.ticker)}</span>
                        <Badge tone="neutral">{h.currency}</Badge>
                      </div>
                      <div className={`${styles.wsRowSub} tabular-nums`}>
                        {planFundOf(h) ? fundLine(h) : `${formatQuantity(h.quantity)} shares`}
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
                </PositionLink>
              ))
            )}
          </div>
        </Card>
      )}

      {activeTab === 'activity' && activityCard}

      {(activeTab === 'overview' || activeTab === 'recurring' || isStockAccountView) &&
        (recurringByAccount.totalCount > 0 || isTypeView || isStockAccountView) && (
        <Card
          title={
            isStockAccountView
              ? stockRecurringGroups.length > 2 ||
                stockRecurringItems.length > stockRecurringGroups.length
                ? (
                  <button
                    type="button"
                    className={styles.stockRecurringTitleButton}
                    aria-haspopup="dialog"
                    onClick={() => setStockRecurringModalOpen(true)}
                  >
                    <span>Recurring investments</span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                )
                : 'Recurring investments'
              : `Recurring Schedule (${recurringByAccount.activeCount} active)`
          }
          subtitle={isStockAccountView ? undefined : (
            Object.keys(recurringByAccount.totalMonthlyByCurrency || {}).length > 0
              ? `Total Est. Monthly: ${Object.entries(recurringByAccount.totalMonthlyByCurrency)
                .map(([ccy, amt]) => `~${maskOrFormat(amt, ccy)}/mo`)
                .join(' · ')} · Detected recurring purchases grouped by account`
              : 'Detected recurring purchases grouped by account'
          )}
          actions={isStockAccountView ? null : (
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
                    ? 'Expand all'
                    : 'Collapse all'}
                </Button>
              )}
              {recurringByAccount.totalCount > recurringByAccount.activeCount && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowPausedRecurring((p) => !p)}
                >
                  {showPausedRecurring ? 'Hide paused' : 'Include paused'}
                </Button>
              )}
            </div>
          )}
        >
          {isStockAccountView ? (
            stockRecurringGroups.length === 0 ? (
              <EmptyState
                title="No active recurring investments detected"
                description={
                  isTypeView
                    ? 'Only recent recurring purchase patterns from these accounts are shown.'
                    : 'Only recent recurring purchase patterns from this account are shown.'
                }
              />
            ) : (
              <div
                className={`${styles.stockRecurringGrid} ${
                  stockRecurringGroups.length === 1 ? styles.stockRecurringGridSingle : ''
                }`}
              >
                {featuredStockRecurringGroups.map(renderStockRecurringCard)}
              </div>
            )
          ) : recurringByAccount.groups.length === 0 ? (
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
                          {brokerageLabel(group.brokerageName)} · {group.activeCount} active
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
                              <th>Paid from</th>
                              <th className={styles.recurringNum}>Order amount</th>
                              <th>Cadence</th>
                              <th className={styles.recurringNum}>Est. Monthly</th>
                              <th className={styles.recurringNum}>Executions</th>
                              <th>Last buy</th>
                              <th>Balance check</th>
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
                                      href={`/positions/${encodeURIComponent(item.ticker)}`}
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
                                    <span className={styles.recurringStatusCell}>
                                      <Badge tone={item.isActive ? 'emerald' : 'amber'} dot>
                                        {item.isActive ? 'Active' : 'Paused'}
                                      </Badge>
                                      {(item.isActive || item.pausedByYou) && (
                                        <PauseRecurringButton item={item} />
                                      )}
                                    </span>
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
                                  href={`/positions/${encodeURIComponent(item.ticker)}`}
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
                                {(item.isActive || item.pausedByYou) && (
                                  <PauseRecurringButton item={item} />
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

      {(isCompactAccountView || (!hasSideBySideContrib && activeTab === 'overview')) &&
        (isCompactAccountView ? recentAccountActivityCard : activityCard)}

      <Modal
        open={accountDetailsOpen}
        onClose={() => setAccountDetailsOpen(false)}
        title="Account details"
      >
        {displayTargetAccount && (
          <div className={styles.stockAccountDetails}>
            <ModalHeaderButton
              label={hideBalances ? 'Show balances' : 'Hide balances'}
              onClick={toggleHideBalances}
            >
              {hideBalances ? (
                <Eye size={16} aria-hidden="true" />
              ) : (
                <EyeOff size={16} aria-hidden="true" />
              )}
            </ModalHeaderButton>
            <AccountSettingsForm
              key={displayTargetAccount.id}
              account={displayTargetAccount}
              name={getAccountPageDisplayName(displayTargetAccount)}
              investedAccountIds={scopedInvestedIds}
              isSample={isSample}
              onSampleRename={setNicknameOverride}
              onSaved={({ nickname, use }) => {
                if (nickname !== undefined) setNicknameOverride(nickname);
                if (use !== undefined) setUseOverride(use);
              }}
            />

            <dl className={styles.stockAccountDetailGrid}>
              <div>
                <dt>Account</dt>
                <dd>{getAccountPageDisplayName(displayTargetAccount)}</dd>
              </div>
              <div>
                <dt>Broker</dt>
                <dd>{brokerageLabel(displayTargetAccount.brokerageName) || '—'}</dd>
              </div>
              <div>
                <dt>Type</dt>
                <dd>{displayTargetAccount.accountType || '—'}</dd>
              </div>
              <div>
                <dt>Currency</dt>
                <dd>{displayTargetAccount.currency || '—'}</dd>
              </div>
              <div>
                <dt>Account number</dt>
                <dd>
                  {maskAccountNumber(displayTargetAccount.maskedAccountNumber) || 'Not provided'}
                </dd>
              </div>
              <div>
                <dt>Account value</dt>
                <dd>{maskOrFormat(heroTotalDisplay, displayCurrency)}</dd>
              </div>
              <div>
                <dt>{isSavingsView ? 'Cash balance' : 'Available to trade'}</dt>
                <dd>
                  {maskOrFormat(
                    displayTargetAccount.cashBalance,
                    displayTargetAccount.currency || displayCurrency
                  )}
                </dd>
              </div>
              <div>
                <dt>Sync status</dt>
                <dd>{displayTargetAccount.connectionStatus || displayTargetAccount.syncSource || '—'}</dd>
              </div>
              {displayTargetAccount.lastSyncedAt && (
                <div>
                  <dt>Last synced</dt>
                  <dd>{formatShortDate(displayTargetAccount.lastSyncedAt)}</dd>
                </div>
              )}
            </dl>

          </div>
        )}
      </Modal>

      <Modal
        open={stockRecurringModalOpen}
        onClose={() => setStockRecurringModalOpen(false)}
        title="All recurring investments"
        wide
      >
        <p className={styles.mutedMeta}>
          Recent detected buys in{' '}
          {isTypeView
            ? `your ${typeViewMatch} accounts`
            : `${cleanAccountTitle(displayTargetAccount)}${
                displayTargetAccount?.brokerageName
                  ? ` - ${brokerageLabel(displayTargetAccount.brokerageName)}`
                  : ''
              }`}{' '}
          only.
        </p>
        <div
          className={`${styles.stockRecurringGrid} ${
            stockRecurringGroups.length === 1 ? styles.stockRecurringGridSingle : ''
          }`}
        >
          {stockRecurringGroups.map((group) => renderStockRecurringCard(group, true))}
        </div>
      </Modal>

      {documentsBroker && (
        <AccountDocumentsModal
          open={documentsOpen}
          onClose={() => setDocumentsOpen(false)}
          brokerage={documentsBroker}
          brokerageLabel={brokerageLabel(documentsBroker)}
          reloadKey={documentsReload}
          fxRate={fxRate}
          onUploadStatements={() => {
            setDocumentsOpen(false);
            setDocumentsUpload('statements');
          }}
          onUploadReceipts={() => {
            setDocumentsOpen(false);
            setDocumentsUpload('receipts');
          }}
        />
      )}
      {documentsBroker && (
        <CsvImportModal
          open={documentsUpload === 'statements'}
          accounts={accounts}
          onClose={backToDocuments}
          onImported={() => refreshPages()}
        />
      )}
      {documentsBroker && documentsUpload === 'receipts' && (
        <ContributionUploadModal
          open
          onClose={backToDocuments}
          autoContributions={autoOnlyContributions}
          savedEntries={contributionEntries}
          fxRate={fxRate}
          displayCurrency={displayCurrency}
          onEntriesChange={() => refreshPages()}
        />
      )}

      <Modal
        open={allocationOpen}
        onClose={() => setAllocationOpen(false)}
        title="Asset allocation"
        wide
      >
        <AllocationDonutChart
          byAssetClass={allocationBySymbol}
          byBrokerage={summary.allocations.byBrokerage}
          byCurrency={summary.allocations.byCurrency}
          bySector={sectorAllocation}
          currency={displayCurrency}
          assetLabel="By Holding"
          embedded
        />
      </Modal>
    </div>
  );
}
