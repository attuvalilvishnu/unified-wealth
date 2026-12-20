'use client';

import { Fragment, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Download,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { Modal } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { buildAccountOptions } from '@/lib/portfolio/accountLabel';
import { buildPortfolioSummary } from '@/lib/portfolio/calculator';
import { downloadCsv } from '@/utils/csvExport';
import {
  formatCurrency,
  formatPercent,
  formatQuantity,
  formatSignedCurrency,
  formatSymbol,
  maskAmount,
} from '@/utils/format';
import styles from './HoldingsView.module.css';

const ASSET_TYPES = ['Equity', 'ETF', 'Bond', 'Cash', 'Real Estate', 'Crypto', 'Other'];

function getHoldingAccountKey(holding) {
  return holding.accountId || `${holding.brokerageName}|${holding.accountName}`;
}

// Nicknamed accounts may not mention their type, so check the type as well as the name.
function matchesAccountType(holding, accountTypeById, type) {
  const accountType = accountTypeById.get(holding.accountId) || holding.accountType || '';
  return `${accountType} ${holding.accountName || ''}`.toUpperCase().includes(type);
}

const SORT_LABELS = {
  marketValue: 'Market Value',
  gain: 'Unrealized P/L',
  ticker: 'Symbol',
  quantity: 'Quantity',
  price: 'Price',
};

function SortIcon({ active, dir }) {
  if (!active) return <ArrowUpDown size={12} />;
  return dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />;
}

export function HoldingsView({
  initialHoldings = [],
  accounts = [],
  fxRate,
  isSample = false,
  initialOpenAdd = false,
  onAddManualHolding,
  onDeleteManualHolding,
}) {
  const { displayCurrency, hideBalances } = usePreferences();
  const [viewMode, setViewMode] = useState('positions'); // 'positions' | 'consolidated'
  const [expandedSymbols, setExpandedSymbols] = useState(() => new Set());
  const [search, setSearch] = useState('');
  const [brokerageFilter, setBrokerageFilter] = useState('ALL');
  const [accountFilter, setAccountFilter] = useState('ALL');
  const [accountTypeFilter, setAccountTypeFilter] = useState('ALL');
  const [currencyFilter, setCurrencyFilter] = useState('ALL');
  const [assetFilter, setAssetFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('marketValue');
  const [sortDir, setSortDir] = useState('desc');

  const [modalOpen, setModalOpen] = useState(Boolean(initialOpenAdd));
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState({
    ticker: '',
    securityName: '',
    brokerage: 'Manual',
    accountName: 'Private Investments',
    assetType: 'ETF',
    quantity: '',
    averageCost: '',
    currentPrice: '',
    currency: 'CAD',
  });

  const summary = useMemo(
    () =>
      buildPortfolioSummary({
        holdings: initialHoldings,
        accounts,
        fxRate,
        displayCurrency,
      }),
    [initialHoldings, accounts, fxRate, displayCurrency]
  );

  const brokerages = useMemo(
    () => Array.from(new Set(summary.holdings.map((h) => h.brokerageName).filter(Boolean))),
    [summary.holdings]
  );

  const accountTypeById = useMemo(
    () => new Map(accounts.map((a) => [a.id, a.accountType])),
    [accounts]
  );

  // Cascade account options based on selected brokerage
  const accountOptions = useMemo(() => {
    const source =
      brokerageFilter === 'ALL'
        ? summary.holdings
        : summary.holdings.filter((h) => h.brokerageName === brokerageFilter);
    const accountsById = new Map(accounts.map((a) => [a.id, a]));
    const held = new Map();
    for (const h of source) {
      const key = getHoldingAccountKey(h);
      held.set(key, accountsById.get(key) || { ...h, id: key });
    }
    return buildAccountOptions(Array.from(held.values()));
  }, [summary.holdings, accounts, brokerageFilter]);

  // Only show asset types that exist in the user's holdings
  const availableAssetTypes = useMemo(() => {
    const present = new Set(summary.holdings.map((h) => h.assetType || 'Other'));
    const ordered = ASSET_TYPES.filter((t) => present.has(t));
    for (const t of present) {
      if (!ordered.includes(t)) ordered.push(t);
    }
    return ordered;
  }, [summary.holdings]);

  const handleBrokerageChange = (nextBrokerage) => {
    setBrokerageFilter(nextBrokerage);
    if (nextBrokerage !== 'ALL' && accountFilter !== 'ALL') {
      const valid = summary.holdings.some(
        (h) => h.brokerageName === nextBrokerage && getHoldingAccountKey(h) === accountFilter
      );
      if (!valid) setAccountFilter('ALL');
    }
  };

  const hasActiveFilters =
    search.trim() !== '' ||
    brokerageFilter !== 'ALL' ||
    accountFilter !== 'ALL' ||
    currencyFilter !== 'ALL' ||
    assetFilter !== 'ALL';

  const resetFilters = () => {
    setSearch('');
    setBrokerageFilter('ALL');
    setAccountFilter('ALL');
    setCurrencyFilter('ALL');
    setAssetFilter('ALL');
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = summary.holdings.filter((h) => {
      if (q) {
        const matches =
          (h.ticker || '').toLowerCase().includes(q) ||
          (h.securityName || '').toLowerCase().includes(q) ||
          (h.accountName || '').toLowerCase().includes(q);
        if (!matches) return false;
      }
      if (brokerageFilter !== 'ALL' && h.brokerageName !== brokerageFilter) return false;
      if (accountFilter !== 'ALL' && getHoldingAccountKey(h) !== accountFilter) return false;
      if (
        accountTypeFilter !== 'ALL' &&
        !matchesAccountType(h, accountTypeById, accountTypeFilter)
      ) {
        return false;
      }
      if (currencyFilter !== 'ALL' && h.currency !== currencyFilter) return false;
      if (assetFilter !== 'ALL' && (h.assetType || 'Other') !== assetFilter) return false;
      return true;
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortBy === 'ticker') return (a.ticker || '').localeCompare(b.ticker || '') * dir;
      if (sortBy === 'quantity') return (a.quantity - b.quantity) * dir;
      if (sortBy === 'price') return ((a.currentPrice ?? -Infinity) - (b.currentPrice ?? -Infinity)) * dir;
      if (sortBy === 'gain') {
        return ((a.unrealizedGainDisplay ?? -Infinity) - (b.unrealizedGainDisplay ?? -Infinity)) * dir;
      }
      return ((a.marketValueDisplay ?? 0) - (b.marketValueDisplay ?? 0)) * dir;
    });
  }, [
    summary.holdings,
    search,
    brokerageFilter,
    accountFilter,
    accountTypeFilter,
    accountTypeById,
    currencyFilter,
    assetFilter,
    sortBy,
    sortDir,
  ]);

  // Consolidated by symbol (maintains currency when uniform)
  const consolidated = useMemo(() => {
    const map = new Map();
    for (const h of filtered) {
      const key = `${(h.ticker || '').toUpperCase()}::${h.currency}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          ticker: h.ticker,
          securityName: h.securityName,
          currency: h.currency,
          assetType: h.assetType || 'Other',
          quantity: 0,
          marketValueDisplay: 0,
          marketValueNative: 0,
          currentPrice: h.currentPrice,
          costTotalNative: 0,
          reliableQty: 0,
          unrealizedGainNative: 0,
          unrealizedGainDisplay: 0,
          hasReliableGain: false,
          rows: [],
        });
      }
      const g = map.get(key);
      g.rows.push(h);
      g.quantity += Number(h.quantity || 0);
      g.marketValueDisplay += Number(h.marketValueDisplay || 0);
      g.marketValueNative += Number(h.marketValueNative || 0);
      if (g.currentPrice === null && h.currentPrice !== null) {
        g.currentPrice = h.currentPrice;
      }
      if (!g.securityName && h.securityName) {
        g.securityName = h.securityName;
      }
      if (h.costBasisReliable && h.costTotalNative !== null && h.unrealizedGainNative !== null) {
        g.hasReliableGain = true;
        g.reliableQty += Number(h.quantity || 0);
        g.costTotalNative += Number(h.costTotalNative || 0);
        g.unrealizedGainNative += Number(h.unrealizedGainNative || 0);
        g.unrealizedGainDisplay += Number(h.unrealizedGainDisplay || 0);
      }
    }

    const groups = Array.from(map.values()).map((g) => {
      const averageCost = g.reliableQty > 0 ? g.costTotalNative / g.reliableQty : null;
      const unrealizedGainPct =
        g.hasReliableGain && g.costTotalNative > 0
          ? (g.unrealizedGainNative / g.costTotalNative) * 100
          : null;
      return {
        ...g,
        averageCost,
        unrealizedGainPct,
      };
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return groups.sort((a, b) => {
      if (sortBy === 'ticker') return (a.ticker || '').localeCompare(b.ticker || '') * dir;
      if (sortBy === 'quantity') return (a.quantity - b.quantity) * dir;
      if (sortBy === 'price') return ((a.currentPrice ?? -Infinity) - (b.currentPrice ?? -Infinity)) * dir;
      if (sortBy === 'gain') {
        const aGain = a.hasReliableGain ? a.unrealizedGainDisplay : -Infinity;
        const bGain = b.hasReliableGain ? b.unrealizedGainDisplay : -Infinity;
        return (aGain - bGain) * dir;
      }
      return (a.marketValueDisplay - b.marketValueDisplay) * dir;
    });
  }, [filtered, sortBy, sortDir]);

  // Totals & KPI metrics
  const kpis = useMemo(() => {
    const allHoldingsValue = summary.holdings.reduce(
      (acc, h) => acc + Number(h.marketValueDisplay || 0),
      0
    );

    let filteredValue = 0;
    let filteredGainDisplay = 0;
    let reliableValueForGain = 0;
    let reliableCount = 0;
    const uniqueSymbols = new Set();
    const uniqueBrokerages = new Set();

    for (const h of filtered) {
      const val = Number(h.marketValueDisplay || 0);
      filteredValue += val;
      if (h.ticker) uniqueSymbols.add(h.ticker.toUpperCase());
      if (h.brokerageName) uniqueBrokerages.add(h.brokerageName);
      if (h.costBasisReliable && h.unrealizedGainDisplay !== null) {
        reliableCount += 1;
        filteredGainDisplay += Number(h.unrealizedGainDisplay || 0);
        reliableValueForGain += val;
      }
    }

    const reliableCostDisplay = reliableValueForGain - filteredGainDisplay;
    const filteredGainPct =
      reliableCount > 0 && reliableCostDisplay > 0
        ? (filteredGainDisplay / reliableCostDisplay) * 100
        : null;

    const shareOfAllHoldings =
      allHoldingsValue > 0 ? (filteredValue / allHoldingsValue) * 100 : null;

    let topHolding = null;
    for (const g of consolidated) {
      if (!topHolding || g.marketValueDisplay > topHolding.marketValueDisplay) {
        topHolding = g;
      }
    }
    const topHoldingWeight =
      topHolding && filteredValue > 0 ? (topHolding.marketValueDisplay / filteredValue) * 100 : null;

    return {
      filteredValue,
      allHoldingsValue,
      shareOfAllHoldings,
      filteredGainDisplay,
      filteredGainPct,
      reliableCount,
      uniqueSymbolCount: uniqueSymbols.size,
      uniqueBrokerageCount: uniqueBrokerages.size,
      topHolding,
      topHoldingWeight,
    };
  }, [summary.holdings, filtered, consolidated]);

  const toggleSort = (col) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir(col === 'ticker' ? 'asc' : 'desc');
    }
  };

  const toggleExpandSymbol = (key) => {
    setExpandedSymbols((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleCreateManual = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.ticker.trim()) {
      setFormError('Ticker symbol is required.');
      return;
    }
    if (!form.quantity || Number(form.quantity) <= 0) {
      setFormError('Quantity must be greater than 0.');
      return;
    }

    if (!onAddManualHolding) {
      setFormError('Sign in to save manual holdings to your database.');
      return;
    }

    setSubmitting(true);
    try {
      await onAddManualHolding({
        ticker: form.ticker.trim().toUpperCase(),
        securityName: form.securityName.trim() || form.ticker.trim().toUpperCase(),
        brokerage: form.brokerage.trim() || 'Manual',
        accountName: form.accountName.trim() || 'Manual Account',
        assetType: form.assetType,
        quantity: Number(form.quantity),
        averageCost: form.averageCost !== '' ? Number(form.averageCost) : null,
        currentPrice: form.currentPrice !== '' ? Number(form.currentPrice) : null,
        currency: form.currency,
      });
      setModalOpen(false);
      setForm({
        ticker: '',
        securityName: '',
        brokerage: 'Manual',
        accountName: 'Private Investments',
        assetType: 'ETF',
        quantity: '',
        averageCost: '',
        currentPrice: '',
        currency: 'CAD',
      });
    } catch (err) {
      setFormError(err.message || 'Unable to save manual holding.');
    } finally {
      setSubmitting(false);
    }
  };

  const getWeightPct = (val) =>
    kpis.filteredValue > 0 && val ? (Number(val) / kpis.filteredValue) * 100 : 0;

  const handleExportCsv = () => {
    downloadCsv(
      `holdings-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        { label: 'Symbol', value: (r) => formatSymbol(r.ticker) },
        { label: 'Security Name', key: 'securityName' },
        { label: 'Brokerage', key: 'brokerageName' },
        { label: 'Account', key: 'accountName' },
        { label: 'Asset Type', key: 'assetType' },
        { label: 'Currency', key: 'currency' },
        { label: 'Quantity', key: 'quantity' },
        { label: 'Avg Cost', key: 'averageCost' },
        { label: 'Price', key: 'currentPrice' },
        { label: `Market Value (${displayCurrency})`, key: 'marketValueDisplay' },
        { label: 'Unrealized P/L (Native)', key: 'unrealizedGainNative' },
      ],
      filtered
    );
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.h1}>Holdings</h1>
          <p className={styles.subtitle}>
            {filtered.length} of {summary.holdings.length} positions
            {viewMode === 'consolidated' ? ` (${consolidated.length} symbols)` : ''} · Valued in{' '}
            {displayCurrency}
            {isSample ? ' (Sample Data)' : ''}
          </p>
        </div>

        <div className={styles.headerActions}>
          <div className={styles.viewToggle} role="group" aria-label="Holdings view mode">
            <button
              type="button"
              className={`${styles.viewToggleBtn} ${
                viewMode === 'positions' ? styles.viewToggleBtnActive : ''
              }`}
              onClick={() => setViewMode('positions')}
            >
              All Positions
            </button>
            <button
              type="button"
              className={`${styles.viewToggleBtn} ${
                viewMode === 'consolidated' ? styles.viewToggleBtnActive : ''
              }`}
              onClick={() => setViewMode('consolidated')}
            >
              By Symbol
            </button>
          </div>

          {filtered.length > 0 && (
            <Button variant="secondary" onClick={handleExportCsv}>
              <Download size={15} />
              <span>Export CSV</span>
            </Button>
          )}

          <Button variant="primary" onClick={() => setModalOpen(true)}>
            <Plus size={15} />
            <span>Add Manual Holding</span>
          </Button>
        </div>
      </header>

      {/* Filtered Summary KPI Strip */}
      <section className={styles.kpiStrip} aria-label="Filtered holdings summary">
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>
            {hasActiveFilters ? 'Filtered Value' : 'Holdings Value'}
          </span>
          <strong className={`${styles.kpiValue} tabular-nums`}>
            {maskAmount(formatCurrency(kpis.filteredValue, displayCurrency), hideBalances)}
          </strong>
          <span className={styles.kpiSub}>
            {hasActiveFilters && kpis.shareOfAllHoldings !== null
              ? `${kpis.shareOfAllHoldings.toFixed(1)}% of all holdings`
              : `Across ${kpis.uniqueBrokerageCount} brokerage${
                  kpis.uniqueBrokerageCount === 1 ? '' : 's'
                }`}
          </span>
        </div>

        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Unrealized P/L</span>
          {kpis.reliableCount > 0 ? (
            <>
              <strong
                className={`${styles.kpiValue} tabular-nums ${
                  kpis.filteredGainDisplay >= 0 ? styles.gainPos : styles.gainNeg
                }`}
              >
                {maskAmount(
                  formatSignedCurrency(kpis.filteredGainDisplay, displayCurrency),
                  hideBalances
                )}
              </strong>
              <span className={styles.kpiSub}>
                {kpis.filteredGainPct !== null
                  ? `${formatPercent(kpis.filteredGainPct, { signed: true, decimals: 2 })} return`
                  : 'Cost basis tracked'}
                {kpis.reliableCount < filtered.length
                  ? ` · ${kpis.reliableCount}/${filtered.length} with cost`
                  : ''}
              </span>
            </>
          ) : (
            <>
              <strong className={`${styles.kpiValue} ${styles.muted}`}>—</strong>
              <span className={styles.kpiSub}>Cost basis unavailable</span>
            </>
          )}
        </div>

        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Positions & Symbols</span>
          <strong className={`${styles.kpiValue} tabular-nums`}>{filtered.length}</strong>
          <span className={styles.kpiSub}>
            {kpis.uniqueSymbolCount} unique symbol{kpis.uniqueSymbolCount === 1 ? '' : 's'}
          </span>
        </div>

        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Top Holding</span>
          {kpis.topHolding ? (
            <>
              <strong className={styles.kpiValue}>
                {formatSymbol(kpis.topHolding.ticker)}
              </strong>
              <span className={`${styles.kpiSub} tabular-nums`}>
                {kpis.topHoldingWeight !== null ? `${kpis.topHoldingWeight.toFixed(1)}% weight` : ''}{' '}
                · {formatCurrency(kpis.topHolding.marketValueDisplay, displayCurrency)}
              </span>
            </>
          ) : (
            <>
              <strong className={`${styles.kpiValue} ${styles.muted}`}>—</strong>
              <span className={styles.kpiSub}>No matching positions</span>
            </>
          )}
        </div>
      </section>

      <Card compact>
        <div className={styles.quickTypeChips} role="group" aria-label="Quick account type filter">
          {['ALL', 'TFSA', 'RRSP', 'FHSA', 'RESP', 'PERSONAL'].filter((t) => {
            if (t === 'ALL') return true;
            return summary.holdings.some((h) => matchesAccountType(h, accountTypeById, t));
          }).map((t) => (
            <button
              key={t}
              type="button"
              className={`${styles.quickChip} ${
                accountTypeFilter === t ? styles.quickChipActive : ''
              }`}
              onClick={() => setAccountTypeFilter(t)}
            >
              {t === 'ALL' ? 'All Accounts' : t === 'PERSONAL' ? 'Personal' : t}
            </button>
          ))}
        </div>
        <div className={styles.filtersCard}>
          <div className={styles.searchWrap}>
            <Search size={15} className={styles.searchIcon} />
            <input
              type="search"
              aria-label="Search holdings"
              placeholder="Search ticker, name, account..."
              className={`${styles.input} ${styles.searchInput}`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <FilterPillDropdown
            prefix="Brokerage:"
            ariaLabel="Filter by brokerage"
            align="left"
            value={brokerageFilter}
            options={[
              { value: 'ALL', label: 'All Brokerages' },
              ...brokerages.map((b) => ({ value: b, label: b })),
            ]}
            onChange={handleBrokerageChange}
          />

          <FilterPillDropdown
            prefix="Account:"
            ariaLabel="Filter by account"
            align="left"
            value={accountFilter}
            options={[
              { value: 'ALL', label: 'All Accounts' },
              ...accountOptions,
            ]}
            onChange={setAccountFilter}
          />

          <FilterPillDropdown
            prefix="Currency:"
            ariaLabel="Filter by currency"
            align="left"
            value={currencyFilter}
            options={[
              { value: 'ALL', label: 'CAD & USD' },
              { value: 'CAD', label: 'CAD Only' },
              { value: 'USD', label: 'USD Only' },
            ]}
            onChange={setCurrencyFilter}
          />

          <FilterPillDropdown
            prefix="Asset:"
            ariaLabel="Filter by asset type"
            align="left"
            value={assetFilter}
            options={[
              { value: 'ALL', label: 'All Asset Types' },
              ...availableAssetTypes.map((t) => ({ value: t, label: t })),
            ]}
            onChange={setAssetFilter}
          />

          <div className={styles.mobileSortOnly}>
            <FilterPillDropdown
              prefix="Sort:"
              ariaLabel="Sort holdings"
              align="left"
              value={sortBy}
              options={Object.entries(SORT_LABELS).map(([val, label]) => ({
                value: val,
                label,
              }))}
              onChange={(val) => toggleSort(val)}
            />
          </div>

          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={resetFilters}>
              Reset
            </Button>
          )}
        </div>
      </Card>

      <Card>
        {filtered.length === 0 ? (
          <EmptyState
            title="No matching holdings"
            description="Adjust your search filters, connect a brokerage, or add a manual holding."
          />
        ) : (
          <>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>
                      <button
                        type="button"
                        className={`${styles.sortBtn} ${
                          sortBy === 'ticker' ? styles.sortBtnActive : ''
                        }`}
                        onClick={() => toggleSort('ticker')}
                      >
                        Symbol <SortIcon active={sortBy === 'ticker'} dir={sortDir} />
                      </button>
                    </th>
                    <th>{viewMode === 'consolidated' ? 'Accounts' : 'Brokerage / Account'}</th>
                    <th>Type</th>
                    <th className={styles.num}>
                      <button
                        type="button"
                        className={`${styles.sortBtn} ${
                          sortBy === 'quantity' ? styles.sortBtnActive : ''
                        }`}
                        onClick={() => toggleSort('quantity')}
                      >
                        Qty <SortIcon active={sortBy === 'quantity'} dir={sortDir} />
                      </button>
                    </th>
                    <th className={styles.num}>Avg Cost</th>
                    <th className={styles.num}>
                      <button
                        type="button"
                        className={`${styles.sortBtn} ${
                          sortBy === 'price' ? styles.sortBtnActive : ''
                        }`}
                        onClick={() => toggleSort('price')}
                      >
                        Price <SortIcon active={sortBy === 'price'} dir={sortDir} />
                      </button>
                    </th>
                    <th className={styles.num}>
                      <button
                        type="button"
                        className={`${styles.sortBtn} ${
                          sortBy === 'marketValue' ? styles.sortBtnActive : ''
                        }`}
                        onClick={() => toggleSort('marketValue')}
                      >
                        Market Value ({displayCurrency}){' '}
                        <SortIcon active={sortBy === 'marketValue'} dir={sortDir} />
                      </button>
                    </th>
                    <th className={styles.num}>Weight</th>
                    <th className={styles.num}>
                      <button
                        type="button"
                        className={`${styles.sortBtn} ${
                          sortBy === 'gain' ? styles.sortBtnActive : ''
                        }`}
                        onClick={() => toggleSort('gain')}
                      >
                        Unrealized P/L <SortIcon active={sortBy === 'gain'} dir={sortDir} />
                      </button>
                    </th>
                    <th className={styles.num} aria-label="Details" />
                  </tr>
                </thead>
                <tbody>
                  {viewMode === 'positions'
                    ? filtered.map((h) => {
                        const weightPct = getWeightPct(h.marketValueDisplay);
                        return (
                          <tr key={h.id}>
                            <td>
                              <Link
                                href={`/holdings/${encodeURIComponent(h.ticker)}`}
                                className={`${styles.symbolCell} ${styles.symbolCellWithLogo}`}
                                title={h.securityName || h.ticker}
                              >
                                <InstrumentLogo
                                  symbol={h.ticker}
                                  assetType={h.assetType}
                                  securityName={h.securityName}
                                  size={30}
                                />
                                <div className={styles.symbolTextWrap}>
                                  <span className={styles.tickerRow}>
                                    <span className={styles.ticker}>{formatSymbol(h.ticker)}</span>
                                    <Badge tone="neutral">{h.currency}</Badge>
                                  </span>
                                  {h.securityName && (
                                    <span className={styles.secName}>{h.securityName}</span>
                                  )}
                                </div>
                              </Link>
                            </td>
                            <td>
                              <div className={styles.symbolCell}>
                                <span className={styles.tickerRow}>
                                  <span>{h.brokerageName}</span>
                                  {h.source === 'manual' && <Badge tone="neutral">Manual</Badge>}
                                </span>
                                <span className={styles.secName}>{h.accountName}</span>
                              </div>
                            </td>
                            <td>
                              <Badge tone="blue">{h.assetType || 'Other'}</Badge>
                            </td>
                            <td className={`${styles.num} tabular-nums`}>
                              {formatQuantity(h.quantity)}
                            </td>
                            <td className={`${styles.num} tabular-nums`}>
                              {h.costBasisReliable ? (
                                formatCurrency(h.averageCost, h.currency, { showCode: true })
                              ) : (
                                <span className={styles.muted}>Unavailable</span>
                              )}
                            </td>
                            <td className={`${styles.num} tabular-nums`}>
                              {h.currentPrice !== null
                                ? formatCurrency(h.currentPrice, h.currency, { showCode: true })
                                : '—'}
                            </td>
                            <td className={`${styles.num} tabular-nums`}>
                              <div>{formatCurrency(h.marketValueDisplay, displayCurrency)}</div>
                              {h.currency !== displayCurrency && (
                                <div className={styles.secName}>
                                  {formatCurrency(h.marketValueNative, h.currency, {
                                    showCode: true,
                                  })}
                                </div>
                              )}
                            </td>
                            <td className={`${styles.num} tabular-nums`}>
                              <div className={styles.weightCell}>
                                <span>{weightPct.toFixed(1)}%</span>
                                <div className={styles.weightBarTrack}>
                                  <div
                                    className={styles.weightBarFill}
                                    style={{ width: `${Math.min(100, Math.max(2, weightPct))}%` }}
                                  />
                                </div>
                              </div>
                            </td>
                            <td className={`${styles.num} tabular-nums`}>
                              {h.costBasisReliable && h.unrealizedGainNative !== null ? (
                                <span
                                  className={
                                    h.unrealizedGainNative >= 0 ? styles.gainPos : styles.gainNeg
                                  }
                                >
                                  {formatSignedCurrency(h.unrealizedGainNative, h.currency)}{' '}
                                  {h.unrealizedGainPct !== null
                                    ? `(${formatPercent(h.unrealizedGainPct, {
                                        signed: true,
                                        decimals: 1,
                                      })})`
                                    : ''}
                                </span>
                              ) : (
                                <span className={styles.muted}>Cost basis missing</span>
                              )}
                            </td>
                            <td className={styles.num}>
                              {h.source === 'manual' && onDeleteManualHolding ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  aria-label={`Delete ${h.ticker}`}
                                  onClick={() => onDeleteManualHolding(h.id)}
                                >
                                  <Trash2 size={14} />
                                </Button>
                              ) : (
                                <Link
                                  href={`/holdings/${encodeURIComponent(h.ticker)}`}
                                  className={styles.rowLinkIcon}
                                  aria-label={`View ${formatSymbol(h.ticker)} details`}
                                >
                                  <ChevronRight size={15} />
                                </Link>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    : consolidated.map((g) => {
                        const isExpanded = expandedSymbols.has(g.key);
                        const weightPct = getWeightPct(g.marketValueDisplay);
                        const hasMultipleAccounts = g.rows.length > 1;
                        return (
                          <Fragment key={g.key}>
                            <tr>
                              <td>
                                <Link
                                  href={`/holdings/${encodeURIComponent(g.ticker)}`}
                                  className={`${styles.symbolCell} ${styles.symbolCellWithLogo}`}
                                  title={g.securityName || g.ticker}
                                >
                                  <InstrumentLogo
                                    symbol={g.ticker}
                                    assetType={g.assetType}
                                    securityName={g.securityName}
                                    size={30}
                                  />
                                  <div className={styles.symbolTextWrap}>
                                    <span className={styles.tickerRow}>
                                      <span className={styles.ticker}>
                                        {formatSymbol(g.ticker)}
                                      </span>
                                      <Badge tone="neutral">{g.currency}</Badge>
                                    </span>
                                    {g.securityName && (
                                      <span className={styles.secName}>{g.securityName}</span>
                                    )}
                                  </div>
                                </Link>
                              </td>
                              <td>
                                {hasMultipleAccounts ? (
                                  <button
                                    type="button"
                                    className={styles.accountChipBtn}
                                    onClick={() => toggleExpandSymbol(g.key)}
                                    aria-expanded={isExpanded}
                                  >
                                    {isExpanded ? (
                                      <ChevronDown size={13} />
                                    ) : (
                                      <ChevronRight size={13} />
                                    )}
                                    <span>{g.rows.length} accounts</span>
                                  </button>
                                ) : (
                                  <div className={styles.symbolCell}>
                                    <span>{g.rows[0].brokerageName}</span>
                                    <span className={styles.secName}>{g.rows[0].accountName}</span>
                                  </div>
                                )}
                              </td>
                              <td>
                                <Badge tone="blue">{g.assetType}</Badge>
                              </td>
                              <td className={`${styles.num} tabular-nums`}>
                                {formatQuantity(g.quantity)}
                              </td>
                              <td className={`${styles.num} tabular-nums`}>
                                {g.averageCost !== null ? (
                                  formatCurrency(g.averageCost, g.currency, { showCode: true })
                                ) : (
                                  <span className={styles.muted}>Unavailable</span>
                                )}
                              </td>
                              <td className={`${styles.num} tabular-nums`}>
                                {g.currentPrice !== null
                                  ? formatCurrency(g.currentPrice, g.currency, { showCode: true })
                                  : '—'}
                              </td>
                              <td className={`${styles.num} tabular-nums`}>
                                <div>{formatCurrency(g.marketValueDisplay, displayCurrency)}</div>
                                {g.currency !== displayCurrency && (
                                  <div className={styles.secName}>
                                    {formatCurrency(g.marketValueNative, g.currency, {
                                      showCode: true,
                                    })}
                                  </div>
                                )}
                              </td>
                              <td className={`${styles.num} tabular-nums`}>
                                <div className={styles.weightCell}>
                                  <span>{weightPct.toFixed(1)}%</span>
                                  <div className={styles.weightBarTrack}>
                                    <div
                                      className={styles.weightBarFill}
                                      style={{
                                        width: `${Math.min(100, Math.max(2, weightPct))}%`,
                                      }}
                                    />
                                  </div>
                                </div>
                              </td>
                              <td className={`${styles.num} tabular-nums`}>
                                {g.hasReliableGain ? (
                                  <span
                                    className={
                                      g.unrealizedGainNative >= 0 ? styles.gainPos : styles.gainNeg
                                    }
                                  >
                                    {formatSignedCurrency(g.unrealizedGainNative, g.currency)}{' '}
                                    {g.unrealizedGainPct !== null
                                      ? `(${formatPercent(g.unrealizedGainPct, {
                                          signed: true,
                                          decimals: 1,
                                        })})`
                                      : ''}
                                  </span>
                                ) : (
                                  <span className={styles.muted}>Cost basis missing</span>
                                )}
                              </td>
                              <td className={styles.num}>
                                <Link
                                  href={`/holdings/${encodeURIComponent(g.ticker)}`}
                                  className={styles.rowLinkIcon}
                                  aria-label={`View ${formatSymbol(g.ticker)} details`}
                                >
                                  <ChevronRight size={15} />
                                </Link>
                              </td>
                            </tr>
                            {hasMultipleAccounts &&
                              isExpanded &&
                              g.rows.map((r) => (
                                <tr key={r.id} className={styles.subRow}>
                                  <td>
                                    <div className={styles.subRowIndent}>
                                      <span className={styles.muted}>{r.brokerageName}</span>
                                    </div>
                                  </td>
                                  <td>
                                    <span className={styles.tickerRow}>
                                      <span>{r.accountName}</span>
                                      {r.source === 'manual' && <Badge tone="neutral">Manual</Badge>}
                                    </span>
                                  </td>
                                  <td />
                                  <td className={`${styles.num} tabular-nums`}>
                                    {formatQuantity(r.quantity)}
                                  </td>
                                  <td className={`${styles.num} tabular-nums`}>
                                    {r.costBasisReliable
                                      ? formatCurrency(r.averageCost, r.currency)
                                      : '—'}
                                  </td>
                                  <td />
                                  <td className={`${styles.num} tabular-nums`}>
                                    {formatCurrency(r.marketValueDisplay, displayCurrency)}
                                  </td>
                                  <td className={`${styles.num} tabular-nums`}>
                                    {getWeightPct(r.marketValueDisplay).toFixed(1)}%
                                  </td>
                                  <td className={`${styles.num} tabular-nums`}>
                                    {r.costBasisReliable && r.unrealizedGainNative !== null ? (
                                      <span
                                        className={
                                          r.unrealizedGainNative >= 0
                                            ? styles.gainPos
                                            : styles.gainNeg
                                        }
                                      >
                                        {formatSignedCurrency(r.unrealizedGainNative, r.currency)}
                                      </span>
                                    ) : (
                                      <span className={styles.muted}>—</span>
                                    )}
                                  </td>
                                  <td className={styles.num}>
                                    {r.source === 'manual' && onDeleteManualHolding && (
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        aria-label={`Delete ${r.ticker}`}
                                        onClick={() => onDeleteManualHolding(r.id)}
                                      >
                                        <Trash2 size={13} />
                                      </Button>
                                    )}
                                  </td>
                                </tr>
                              ))}
                          </Fragment>
                        );
                      })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={6}>
                      Total ({filtered.length} position{filtered.length === 1 ? '' : 's'} ·{' '}
                      {kpis.uniqueSymbolCount} symbol{kpis.uniqueSymbolCount === 1 ? '' : 's'})
                    </td>
                    <td className={`${styles.num} tabular-nums`}>
                      {formatCurrency(kpis.filteredValue, displayCurrency)}
                    </td>
                    <td className={`${styles.num} tabular-nums`}>100.0%</td>
                    <td className={`${styles.num} tabular-nums`}>
                      {kpis.reliableCount > 0 ? (
                        <span
                          className={
                            kpis.filteredGainDisplay >= 0 ? styles.gainPos : styles.gainNeg
                          }
                        >
                          {formatSignedCurrency(kpis.filteredGainDisplay, displayCurrency)}
                          {kpis.filteredGainPct !== null
                            ? ` (${formatPercent(kpis.filteredGainPct, {
                                signed: true,
                                decimals: 1,
                              })})`
                            : ''}
                        </span>
                      ) : (
                        <span className={styles.muted}>—</span>
                      )}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className={styles.mobileList}>
              {viewMode === 'positions'
                ? filtered.map((h) => (
                    <article key={h.id} className={styles.mobileItem}>
                      <div className={styles.mobileTop}>
                        <Link
                          href={`/holdings/${encodeURIComponent(h.ticker)}`}
                          className={styles.mobileSymbolWrap}
                        >
                          <InstrumentLogo
                            symbol={h.ticker}
                            assetType={h.assetType}
                            securityName={h.securityName}
                            size={30}
                          />
                          <div>
                            <div className={styles.ticker} title={h.securityName || h.ticker}>
                              {formatSymbol(h.ticker)} · <Badge tone="neutral">{h.currency}</Badge>
                            </div>
                            <div className={styles.secName}>
                              {h.brokerageName} ({h.accountName})
                            </div>
                          </div>
                        </Link>
                        <div className={styles.mobileTopRight}>
                          <Badge tone="blue">{h.assetType || 'Other'}</Badge>
                          {h.source === 'manual' && onDeleteManualHolding && (
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Delete ${h.ticker}`}
                              onClick={() => onDeleteManualHolding(h.id)}
                            >
                              <Trash2 size={14} />
                            </Button>
                          )}
                        </div>
                      </div>

                      <div className={styles.mobileGrid}>
                        <div>
                          <span className={styles.mobileLabel}>
                            Market Value ({displayCurrency}) · {getWeightPct(h.marketValueDisplay).toFixed(1)}%
                          </span>
                          <strong className="tabular-nums">
                            {formatCurrency(h.marketValueDisplay, displayCurrency)}
                          </strong>
                        </div>
                        <div>
                          <span className={styles.mobileLabel}>Unrealized P/L</span>
                          {h.costBasisReliable && h.unrealizedGainNative !== null ? (
                            <strong
                              className={`tabular-nums ${
                                h.unrealizedGainNative >= 0 ? styles.gainPos : styles.gainNeg
                              }`}
                            >
                              {formatSignedCurrency(h.unrealizedGainNative, h.currency)}{' '}
                              {h.unrealizedGainPct !== null
                                ? `(${formatPercent(h.unrealizedGainPct, {
                                    signed: true,
                                    decimals: 1,
                                  })})`
                                : ''}
                            </strong>
                          ) : (
                            <span className={styles.muted}>Cost basis missing</span>
                          )}
                        </div>
                        <div>
                          <span className={styles.mobileLabel}>Quantity</span>
                          <span className="tabular-nums">{formatQuantity(h.quantity)}</span>
                        </div>
                        <div>
                          <span className={styles.mobileLabel}>Avg Cost / Price</span>
                          <span className="tabular-nums">
                            {h.costBasisReliable ? formatCurrency(h.averageCost, h.currency) : '—'}{' '}
                            /{' '}
                            {h.currentPrice !== null
                              ? formatCurrency(h.currentPrice, h.currency)
                              : '—'}
                          </span>
                        </div>
                      </div>
                    </article>
                  ))
                : consolidated.map((g) => {
                    const isExpanded = expandedSymbols.has(g.key);
                    const hasMultiple = g.rows.length > 1;
                    return (
                      <article key={g.key} className={styles.mobileItem}>
                        <div className={styles.mobileTop}>
                          <Link
                            href={`/holdings/${encodeURIComponent(g.ticker)}`}
                            className={styles.mobileSymbolWrap}
                          >
                            <InstrumentLogo
                              symbol={g.ticker}
                              assetType={g.assetType}
                              securityName={g.securityName}
                              size={30}
                            />
                            <div>
                              <div className={styles.ticker} title={g.securityName || g.ticker}>
                                {formatSymbol(g.ticker)} · <Badge tone="neutral">{g.currency}</Badge>
                              </div>
                              <div className={styles.secName}>
                                {g.securityName ||
                                  (hasMultiple
                                    ? `${g.rows.length} accounts`
                                    : `${g.rows[0].brokerageName} (${g.rows[0].accountName})`)}
                              </div>
                            </div>
                          </Link>
                          <div className={styles.mobileTopRight}>
                            <Badge tone="blue">{g.assetType}</Badge>
                            {hasMultiple && (
                              <button
                                type="button"
                                className={styles.accountChipBtn}
                                onClick={() => toggleExpandSymbol(g.key)}
                              >
                                {g.rows.length} accts
                                {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                              </button>
                            )}
                          </div>
                        </div>

                        <div className={styles.mobileGrid}>
                          <div>
                            <span className={styles.mobileLabel}>
                              Market Value ({displayCurrency}) ·{' '}
                              {getWeightPct(g.marketValueDisplay).toFixed(1)}%
                            </span>
                            <strong className="tabular-nums">
                              {formatCurrency(g.marketValueDisplay, displayCurrency)}
                            </strong>
                          </div>
                          <div>
                            <span className={styles.mobileLabel}>Unrealized P/L</span>
                            {g.hasReliableGain ? (
                              <strong
                                className={`tabular-nums ${
                                  g.unrealizedGainNative >= 0 ? styles.gainPos : styles.gainNeg
                                }`}
                              >
                                {formatSignedCurrency(g.unrealizedGainNative, g.currency)}{' '}
                                {g.unrealizedGainPct !== null
                                  ? `(${formatPercent(g.unrealizedGainPct, {
                                      signed: true,
                                      decimals: 1,
                                    })})`
                                  : ''}
                              </strong>
                            ) : (
                              <span className={styles.muted}>Cost basis missing</span>
                            )}
                          </div>
                          <div>
                            <span className={styles.mobileLabel}>Total Quantity</span>
                            <span className="tabular-nums">{formatQuantity(g.quantity)}</span>
                          </div>
                          <div>
                            <span className={styles.mobileLabel}>Avg Cost / Price</span>
                            <span className="tabular-nums">
                              {g.averageCost !== null
                                ? formatCurrency(g.averageCost, g.currency)
                                : '—'}{' '}
                              /{' '}
                              {g.currentPrice !== null
                                ? formatCurrency(g.currentPrice, g.currency)
                                : '—'}
                            </span>
                          </div>
                        </div>

                        {hasMultiple && isExpanded && (
                          <div className={styles.mobileAccountsBox}>
                            {g.rows.map((r) => (
                              <div key={r.id} className={styles.mobileAccountRow}>
                                <span>
                                  {r.brokerageName} · {r.accountName}
                                </span>
                                <span className="tabular-nums">
                                  {formatQuantity(r.quantity)} ·{' '}
                                  {formatCurrency(r.marketValueDisplay, displayCurrency)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </article>
                    );
                  })}
            </div>
          </>
        )}
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Add Manual Holding">
        <form onSubmit={handleCreateManual}>
          <div className={styles.formGrid}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Ticker Symbol *</span>
              <input
                className={styles.input}
                value={form.ticker}
                onChange={(e) => setForm({ ...form, ticker: e.target.value })}
                placeholder="e.g. XEQT.TO"
                required
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Currency *</span>
              <select
                className={styles.select}
                value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}
              >
                <option value="CAD">CAD</option>
                <option value="USD">USD</option>
              </select>
            </label>
            <label className={`${styles.field} ${styles.fieldFull}`}>
              <span className={styles.fieldLabel}>Security Name</span>
              <input
                className={styles.input}
                value={form.securityName}
                onChange={(e) => setForm({ ...form, securityName: e.target.value })}
                placeholder="e.g. iShares Core Equity ETF Portfolio"
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Institution / Brokerage</span>
              <input
                className={styles.input}
                value={form.brokerage}
                onChange={(e) => setForm({ ...form, brokerage: e.target.value })}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Account Name</span>
              <input
                className={styles.input}
                value={form.accountName}
                onChange={(e) => setForm({ ...form, accountName: e.target.value })}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Asset Type</span>
              <select
                className={styles.select}
                value={form.assetType}
                onChange={(e) => setForm({ ...form, assetType: e.target.value })}
              >
                {ASSET_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Quantity *</span>
              <input
                type="number"
                step="any"
                min="0"
                className={styles.input}
                value={form.quantity}
                onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                required
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Average Cost (per unit)</span>
              <input
                type="number"
                step="any"
                min="0"
                className={styles.input}
                value={form.averageCost}
                onChange={(e) => setForm({ ...form, averageCost: e.target.value })}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Current Price (per unit)</span>
              <input
                type="number"
                step="any"
                min="0"
                className={styles.input}
                value={form.currentPrice}
                onChange={(e) => setForm({ ...form, currentPrice: e.target.value })}
              />
            </label>
          </div>

          {formError && <p className={styles.formError}>{formError}</p>}

          <div className={styles.formActions}>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="solid" type="submit" disabled={submitting}>
              {submitting ? 'Saving…' : 'Save Holding'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
