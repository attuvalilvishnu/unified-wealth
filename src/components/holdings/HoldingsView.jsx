'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Download, Plus, Search, SlidersHorizontal, Trash2 } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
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
  HIDDEN_AMOUNT,
} from '@/utils/format';
import styles from './HoldingsView.module.css';

const ACCOUNT_TYPES = ['TFSA', 'RRSP', 'FHSA', 'RESP', 'PERSONAL'];
const ASSET_TYPES = ['Equity', 'ETF', 'Bond', 'Cash', 'Real Estate', 'Crypto', 'Other'];

function getHoldingAccountKey(holding) {
  return holding.accountId || `${holding.brokerageName}|${holding.accountName}`;
}

// Nicknamed accounts may not mention their type, so check the type as well as the name.
function matchesAccountType(holding, accountTypeById, type) {
  const accountType = accountTypeById.get(holding.accountId) || holding.accountType || '';
  return `${accountType} ${holding.accountName || ''}`.toUpperCase().includes(type);
}

// Positions without a known gain always go last, whichever way the list is sorted.
function compareGain(a, b, dir) {
  const aGain = a.unrealizedGainDisplay ?? null;
  const bGain = b.unrealizedGainDisplay ?? null;
  if (aGain === null || bGain === null) return (aGain === null) - (bGain === null);
  return (aGain - bGain) * dir;
}

const compareValue = (a, b) => (a.marketValueDisplay ?? 0) - (b.marketValueDisplay ?? 0);

const SORTS = {
  'value-desc': { label: 'Highest value', compare: (a, b) => compareValue(b, a) },
  'value-asc': { label: 'Lowest value', compare: compareValue },
  'gain-desc': { label: 'Highest gain', compare: (a, b) => compareGain(a, b, -1) },
  'gain-asc': { label: 'Lowest gain', compare: (a, b) => compareGain(a, b, 1) },
  symbol: {
    label: 'Symbol',
    compare: (a, b) => (a.ticker || '').localeCompare(b.ticker || ''),
  },
};

function HoldingRow({
  item,
  accountText,
  displayCurrency,
  hideBalances,
  weightPct,
  isManual,
  onDelete,
}) {
  const symbol = formatSymbol(item.ticker);
  const gain = item.unrealizedGainDisplay ?? null;
  const gainPct = item.unrealizedGainPct ?? null;
  const tone = !gain ? '' : gain > 0 ? styles.gainPos : styles.gainNeg;
  const gainText = [
    gain !== null && !hideBalances ? formatSignedCurrency(gain, displayCurrency) : null,
    gainPct !== null ? formatPercent(gainPct, { signed: true, decimals: 1 }) : null,
  ].filter(Boolean);
  const positionText =
    item.currentPrice !== null && item.currentPrice !== undefined
      ? `${formatQuantity(item.quantity)} @ ${formatCurrency(item.currentPrice, item.currency, {
          showCode: true,
        })}`
      : formatQuantity(item.quantity);

  return (
    <li className={styles.item}>
      <Link href={`/holdings/${encodeURIComponent(item.ticker)}`} className={styles.row}>
        <div className={styles.rowLeft}>
          <InstrumentLogo
            symbol={item.ticker}
            assetType={item.assetType}
            securityName={item.securityName}
            size={36}
          />
          <div className={styles.rowText}>
            <div className={styles.rowTitle}>
              <span>{symbol}</span>
              {isManual && <Badge tone="neutral">Manual</Badge>}
              {item.securityName && item.securityName !== item.ticker && (
                <span className={styles.securityName}>{item.securityName}</span>
              )}
            </div>
            <div className={`${styles.rowSub} tabular-nums`}>
              {[accountText, hideBalances ? null : positionText].filter(Boolean).join(' · ')}
            </div>
          </div>
        </div>
        <div className={`${styles.rowRight} tabular-nums`}>
          <span className={styles.rowValue}>
            {hideBalances ? HIDDEN_AMOUNT : formatCurrency(item.marketValueDisplay, displayCurrency)}
          </span>
          <span className={styles.rowSub}>
            {gainText.length > 0 ? (
              <span className={tone}>
                {gainText.length === 2 ? `${gainText[0]} (${gainText[1]})` : gainText[0]}
              </span>
            ) : (
              'No cost data'
            )}
            <span className={styles.weight}> · {weightPct.toFixed(1)}% of list</span>
          </span>
        </div>
      </Link>
      {onDelete && (
        <Button variant="ghost" size="sm" aria-label={`Delete ${symbol}`} onClick={onDelete}>
          <Trash2 size={14} aria-hidden="true" />
        </Button>
      )}
    </li>
  );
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
  const { displayCurrency, setDisplayCurrency, hideBalances } = usePreferences();
  const [viewMode, setViewMode] = useState('positions'); // 'positions' | 'consolidated'
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [brokerageFilter, setBrokerageFilter] = useState('ALL');
  const [accountFilter, setAccountFilter] = useState('ALL');
  const [accountTypeFilter, setAccountTypeFilter] = useState('ALL');
  const [currencyFilter, setCurrencyFilter] = useState('ALL');
  const [assetFilter, setAssetFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('value-desc');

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

  const activeFilterCount = [
    brokerageFilter,
    accountFilter,
    accountTypeFilter,
    currencyFilter,
    assetFilter,
  ].filter((value) => value !== 'ALL').length;
  const hasActiveFilters = search.trim() !== '' || activeFilterCount > 0;

  const resetFilters = () => {
    setSearch('');
    setBrokerageFilter('ALL');
    setAccountFilter('ALL');
    setAccountTypeFilter('ALL');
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

    return list.sort(SORTS[sortBy].compare);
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
          currentPrice: h.currentPrice,
          costTotalNative: 0,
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
      if (g.currentPrice === null && h.currentPrice !== null) {
        g.currentPrice = h.currentPrice;
      }
      if (!g.securityName && h.securityName) {
        g.securityName = h.securityName;
      }
      if (h.costBasisReliable && h.costTotalNative !== null && h.unrealizedGainNative !== null) {
        g.hasReliableGain = true;
        g.costTotalNative += Number(h.costTotalNative || 0);
        g.unrealizedGainNative += Number(h.unrealizedGainNative || 0);
        g.unrealizedGainDisplay += Number(h.unrealizedGainDisplay || 0);
      }
    }

    const groups = Array.from(map.values()).map((g) => {
      const unrealizedGainPct =
        g.hasReliableGain && g.costTotalNative > 0
          ? (g.unrealizedGainNative / g.costTotalNative) * 100
          : null;
      return {
        ...g,
        unrealizedGainDisplay: g.hasReliableGain ? g.unrealizedGainDisplay : null,
        unrealizedGainPct,
      };
    });

    return groups.sort(SORTS[sortBy].compare);
  }, [filtered, sortBy]);

  // Totals for the positions currently shown
  const totals = useMemo(() => {
    const allHoldingsValue = summary.holdings.reduce(
      (acc, h) => acc + Number(h.marketValueDisplay || 0),
      0
    );

    let filteredValue = 0;
    let filteredGainDisplay = 0;
    let reliableValueForGain = 0;
    let reliableCount = 0;
    const uniqueBrokerages = new Set();

    for (const h of filtered) {
      const val = Number(h.marketValueDisplay || 0);
      filteredValue += val;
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

    return {
      filteredValue,
      shareOfAllHoldings,
      filteredGainDisplay,
      filteredGainPct,
      reliableCount,
      uniqueBrokerageCount: uniqueBrokerages.size,
    };
  }, [summary.holdings, filtered]);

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
    totals.filteredValue > 0 && val ? (Number(val) / totals.filteredValue) * 100 : 0;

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

  const isGrouped = viewMode === 'consolidated';
  const rows = isGrouped ? consolidated : filtered;
  const accountTypes = ACCOUNT_TYPES.filter((type) =>
    summary.holdings.some((h) => matchesAccountType(h, accountTypeById, type))
  );
  const gainTone =
    totals.filteredGainDisplay > 0
      ? styles.gainPos
      : totals.filteredGainDisplay < 0
        ? styles.gainNeg
        : styles.muted;

  return (
    <div className={styles.page}>
      <header className={styles.topBar}>
        <div className={styles.titleGroup}>
          <h1 className={styles.eyebrow}>Holdings</h1>
          {isSample && <Badge tone="amber">Sample Preview</Badge>}
        </div>
        <Button variant="primary" size="sm" pill onClick={() => setModalOpen(true)}>
          <Plus size={14} aria-hidden="true" />
          <span>Add holding</span>
        </Button>
      </header>

      <section className={styles.hero} aria-label="Holdings summary">
        <div className={styles.heroRow}>
          <div className={styles.heroAmountRow}>
            <span className={`${styles.heroAmount} tabular-nums`}>
              {hideBalances
                ? HIDDEN_AMOUNT
                : formatCurrency(totals.filteredValue, displayCurrency)}
            </span>
            <span className={styles.heroCurrency}>{displayCurrency}</span>
          </div>
          <div className={styles.currencySwitch} role="group" aria-label="Display currency">
            {['CAD', 'USD'].map((curr) => (
              <button
                key={curr}
                type="button"
                className={`${styles.currencyBtn} ${
                  displayCurrency === curr ? styles.currencyBtnActive : ''
                }`}
                aria-pressed={displayCurrency === curr}
                onClick={() => setDisplayCurrency(curr)}
              >
                {curr}
              </button>
            ))}
          </div>
        </div>
        {totals.reliableCount > 0 && (
          <div className={`${styles.heroReturn} tabular-nums`}>
            <span className={gainTone}>
              {hideBalances
                ? HIDDEN_AMOUNT
                : formatSignedCurrency(totals.filteredGainDisplay, displayCurrency)}
              {totals.filteredGainPct !== null &&
                ` (${formatPercent(totals.filteredGainPct, { signed: true, decimals: 2 })})`}
            </span>
            <span className={styles.heroNote}>
              {' '}
              unrealized gain
              {totals.reliableCount < filtered.length &&
                ` on ${totals.reliableCount} of ${filtered.length} positions`}
            </span>
          </div>
        )}
        <p className={`${styles.heroNote} ${styles.heroMeta} tabular-nums`}>
          {hasActiveFilters
            ? `${filtered.length} of ${summary.holdings.length} positions${
                totals.shareOfAllHoldings !== null
                  ? ` · ${totals.shareOfAllHoldings.toFixed(1)}% of all holdings`
                  : ''
              }`
            : `${filtered.length} ${filtered.length === 1 ? 'position' : 'positions'} across ${
                totals.uniqueBrokerageCount
              } ${totals.uniqueBrokerageCount === 1 ? 'brokerage' : 'brokerages'}`}
        </p>
      </section>

      <section className={styles.listSection} aria-labelledby="holdings-list">
        <div className={styles.sectionHeading}>
          <h2 id="holdings-list">
            {isGrouped ? 'Symbols' : 'Positions'} ({rows.length})
          </h2>
          <div className={styles.viewToggle} role="group" aria-label="Holdings view mode">
            {[
              ['positions', 'All positions'],
              ['consolidated', 'By symbol'],
            ].map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                className={`${styles.viewToggleBtn} ${
                  viewMode === mode ? styles.viewToggleBtnActive : ''
                }`}
                aria-pressed={viewMode === mode}
                onClick={() => setViewMode(mode)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.toolbar}>
          <div className={styles.searchWrap}>
            <Search size={15} className={styles.searchIcon} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search holdings"
              placeholder="Search symbol, name or account"
              className={styles.searchInput}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button
            type="button"
            className={styles.pillBtn}
            aria-expanded={filtersOpen}
            aria-controls="holdings-filters"
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <SlidersHorizontal size={13} aria-hidden="true" />
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </button>
          <FilterPillDropdown
            prefix="Sort:"
            ariaLabel="Sort holdings"
            value={sortBy}
            options={Object.entries(SORTS).map(([value, { label }]) => ({ value, label }))}
            onChange={setSortBy}
            isActive={sortBy !== 'value-desc'}
          />
          {filtered.length > 0 && (
            <button
              type="button"
              className={styles.pillBtn}
              aria-label="Export CSV"
              title="Export CSV"
              onClick={handleExportCsv}
            >
              <Download size={13} aria-hidden="true" />
              <span className={styles.exportLabel}>Export CSV</span>
            </button>
          )}
        </div>

        {filtersOpen && (
          <div id="holdings-filters" className={styles.filters} role="group" aria-label="Filters">
            <FilterPillDropdown
              prefix="Brokerage:"
              ariaLabel="Filter by brokerage"
              align="left"
              value={brokerageFilter}
              options={[
                { value: 'ALL', label: 'All' },
                ...brokerages.map((b) => ({ value: b, label: b })),
              ]}
              onChange={handleBrokerageChange}
            />
            {accountTypes.length > 1 && (
              <FilterPillDropdown
                prefix="Account type:"
                ariaLabel="Filter by type of account"
                align="left"
                value={accountTypeFilter}
                options={[
                  { value: 'ALL', label: 'All' },
                  ...accountTypes.map((type) => ({
                    value: type,
                    label: type === 'PERSONAL' ? 'Personal' : type,
                  })),
                ]}
                onChange={setAccountTypeFilter}
              />
            )}
            <FilterPillDropdown
              prefix="Account:"
              ariaLabel="Filter by account"
              align="left"
              value={accountFilter}
              options={[{ value: 'ALL', label: 'All' }, ...accountOptions]}
              onChange={setAccountFilter}
            />
            <FilterPillDropdown
              prefix="Currency:"
              ariaLabel="Filter by currency"
              align="left"
              value={currencyFilter}
              options={[
                { value: 'ALL', label: 'All' },
                { value: 'CAD', label: 'CAD' },
                { value: 'USD', label: 'USD' },
              ]}
              onChange={setCurrencyFilter}
            />
            <FilterPillDropdown
              prefix="Asset:"
              ariaLabel="Filter by asset type"
              align="left"
              value={assetFilter}
              options={[
                { value: 'ALL', label: 'All' },
                ...availableAssetTypes.map((t) => ({ value: t, label: t })),
              ]}
              onChange={setAssetFilter}
            />
          </div>
        )}
        {hasActiveFilters && (
          <button type="button" className={styles.resetBtn} onClick={resetFilters}>
            Clear search and filters
          </button>
        )}

        {rows.length === 0 ? (
          <EmptyState
            title={hasActiveFilters ? 'No matching holdings' : 'No holdings yet'}
            description={
              hasActiveFilters
                ? 'Try a different search or clear the filters.'
                : 'Connect a brokerage or add a holding yourself.'
            }
          />
        ) : (
          <ul className={styles.list}>
            {rows.map((item) => {
              const single = isGrouped ? item.rows[0] : item;
              return (
                <HoldingRow
                  key={isGrouped ? item.key : item.id}
                  item={item}
                  accountText={
                    isGrouped && item.rows.length > 1
                      ? `${item.rows.length} accounts`
                      : [...new Set([single.accountName, single.brokerageName])]
                          .filter(Boolean)
                          .join(' · ')
                  }
                  displayCurrency={displayCurrency}
                  hideBalances={hideBalances}
                  weightPct={getWeightPct(item.marketValueDisplay)}
                  isManual={!isGrouped && item.source === 'manual' && item.brokerageName !== 'Manual'}
                  onDelete={
                    !isGrouped && item.source === 'manual' && onDeleteManualHolding
                      ? () => onDeleteManualHolding(item.id)
                      : undefined
                  }
                />
              );
            })}
          </ul>
        )}
      </section>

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
