'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Eye, EyeOff, Pencil } from 'lucide-react';
import { AllocationDonutChart } from '@/components/charts/AllocationDonutChart';
import { PerformanceAreaChart } from '@/components/charts/PerformanceAreaChart';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { buildPortfolioSummary, convertCurrency } from '@/lib/portfolio/calculator';
import {
  buildRegisteredContributions,
  getExcludedTransferIdsServerSnapshot,
  getExcludedTransferIdsSnapshot,
  normalizeRegisteredType,
  subscribeExcludedTransferIds,
  toggleExcludedTransferId,
} from '@/lib/portfolio/contributions';
import { computePortfolioSectorBreakdown } from '@/lib/portfolio/sectorBreakdown';
import {
  formatCurrency,
  formatPercent,
  formatQuantity,
  formatShortDate,
  formatSignedCurrency,
  formatSymbol,
} from '@/utils/format';
import styles from './AccountDetailClient.module.css';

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
  fxRate,
  isSample = false,
}) {
  const { displayCurrency, setDisplayCurrency } = usePreferences();
  const [hideBalances, setHideBalances] = useState(false);

  const isCashView = accountId === 'cash';
  const targetAccount = useMemo(
    () => (isCashView ? null : accounts.find((a) => a.id === accountId) || null),
    [accounts, accountId, isCashView]
  );

  const scopedAccounts = useMemo(() => {
    if (isCashView) {
      return accounts.filter((a) => Number(a.cashBalance || 0) > 0);
    }
    return targetAccount ? [targetAccount] : [];
  }, [accounts, isCashView, targetAccount]);

  const scopedHoldings = useMemo(() => {
    if (isCashView) {
      return holdings.filter((h) => String(h.assetType || '').toUpperCase() === 'CASH');
    }
    if (!targetAccount) return [];
    return holdings.filter((h) => h.accountId === targetAccount.id);
  }, [holdings, isCashView, targetAccount]);

  const scopedTransactions = useMemo(() => {
    if (isCashView) {
      return transactions.filter((tx) => {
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
    if (!targetAccount) return [];
    return transactions.filter((tx) => tx.accountId === targetAccount.id);
  }, [transactions, isCashView, targetAccount]);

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

  const sectorAllocation = useMemo(
    () => (isCashView ? [] : computePortfolioSectorBreakdown(summary.holdings)),
    [isCashView, summary.holdings]
  );

  // Account total value: for a specific account, prefer account.totalBalance if holdings+cash is 0
  const heroTotalDisplay = useMemo(() => {
    if (isCashView) {
      return summary.totals.totalCashDisplay ?? 0;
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
  }, [isCashView, summary.totals, targetAccount, displayCurrency, fxRate]);

  const heroTotalCad = useMemo(() => {
    if (isCashView) return summary.totals.totalCashCad ?? 0;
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
  }, [isCashView, summary.totals, targetAccount, fxRate]);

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

  const registeredType =
    !isCashView && targetAccount ? normalizeRegisteredType(targetAccount.accountType) : null;

  const { accountContribution, accountCashflows } = useMemo(() => {
    if (!registeredType || !targetAccount) {
      return { accountContribution: null, accountCashflows: [] };
    }
    const res = buildRegisteredContributions({
      accounts: [targetAccount],
      transactions: scopedTransactions,
      fxRate,
      targetCurrency: displayCurrency,
      excludedTransactionIds: excludedTransferIds,
      excludedOverrides: transferOverrides,
    });
    return {
      accountContribution: res.byAccountId[targetAccount.id] || null,
      accountCashflows: res.cashflowTransactions || [],
    };
  }, [
    registeredType,
    targetAccount,
    scopedTransactions,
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

  if (!isCashView && !targetAccount) {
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

        <div className={styles.currencySwitch} role="group" aria-label="Display currency">
          {['CAD', 'USD'].map((curr) => (
            <button
              key={curr}
              type="button"
              className={`${styles.currencyBtn} ${
                displayCurrency === curr ? styles.currencyBtnActive : ''
              }`}
              onClick={() => setDisplayCurrency(curr)}
            >
              {curr}
            </button>
          ))}
        </div>
      </header>

      {/* Wealthsimple Account / Cash Hero */}
      <section className={styles.hero}>
        <div className={styles.heroMeta}>
          <span className={styles.heroEyebrow}>
            {isCashView
              ? 'Cash & Save'
              : `${displayTargetAccount.brokerageName} · ${displayTargetAccount.currency}${
                  displayTargetAccount.maskedAccountNumber
                    ? ` · ${displayTargetAccount.maskedAccountNumber}`
                    : ''
                }`}
          </span>
          {!isCashView && editingNickname ? (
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
                {isCashView ? 'Cash & Liquidity' : cleanAccountTitle(displayTargetAccount)}
              </h1>
              {!isCashView && displayTargetAccount && (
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
                className={`${
                  gainVal >= 0 ? styles.gainPos : styles.gainNeg
                } tabular-nums`}
              >
                {formatSignedCurrency(gainVal, displayCurrency)}
                {gainPct !== null
                  ? ` (${formatPercent(gainPct, { signed: true, decimals: 2 })}) all time`
                  : ''}
              </span>
            )}
            <span className={`${styles.cashPill} tabular-nums`}>
              Cash: {maskOrFormat(targetAccount.cashBalance, targetAccount.currency)}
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
              const currYear = String(new Date().getFullYear());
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
                          width: `${
                            maxYr > 0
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

      {/* Cash View: Accounts Holding Cash */}
      {isCashView ? (
        <section className={styles.listSection}>
          <h2 className={styles.sectionHeading}>Cash by Account</h2>
          <div className={styles.wsListCard}>
            {scopedAccounts.length === 0 ? (
              <div style={{ padding: 20 }}>
                <EmptyState
                  title="No cash balances"
                  description="None of your connected accounts currently hold uninvested cash."
                />
              </div>
            ) : (
              scopedAccounts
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
        </section>
      ) : (
        /* Account View: Scoped Holdings List */
        <section className={styles.listSection}>
          <div className={styles.sectionHeaderRow}>
            <h2 className={styles.sectionHeading}>
              Holdings ({summary.holdings.length})
            </h2>
            {Number(targetAccount.cashBalance || 0) > 0 && (
              <span className={`${styles.mutedMeta} tabular-nums`}>
                + {maskOrFormat(targetAccount.cashBalance, targetAccount.currency)} uninvested cash
              </span>
            )}
          </div>

          <div className={styles.wsListCard}>
            {summary.holdings.length === 0 ? (
              <div style={{ padding: 20 }}>
                <EmptyState
                  title="No holdings in this account"
                  description={
                    Number(targetAccount.cashBalance || 0) > 0
                      ? `This account holds ${formatCurrency(targetAccount.cashBalance, targetAccount.currency)} in cash.`
                      : 'No equity, ETF, or crypto positions are currently held in this account.'
                  }
                />
              </div>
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
                        className={`${
                          h.unrealizedGainNative >= 0 ? styles.gainPos : styles.gainNeg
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
        </section>
      )}

      {/* Scoped Recent Activity */}
      <Card
        title={isCashView ? 'Recent Cash Activity' : 'Account Activity'}
        subtitle={`${scopedTransactions.length} recorded transactions`}
      >
        {scopedTransactions.length === 0 ? (
          <EmptyState
            title="No recent activity"
            description="No transactions were synced for this account in the recent history window."
          />
        ) : (
          <div className={styles.txList}>
            {scopedTransactions.slice(0, 12).map((tx) => {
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
                      {isCashView ? ` · ${tx.brokerageName} (${tx.accountName})` : ''}
                    </div>
                  </div>
                  <span
                    className={`${styles.wsRowValue} ${
                      isPos ? styles.gainPos : ''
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
      </Card>
    </div>
  );
}
