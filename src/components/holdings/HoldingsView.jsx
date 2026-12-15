'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowUpDown, Plus, Search, Trash2 } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { Modal } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { buildPortfolioSummary } from '@/lib/portfolio/calculator';
import {
  formatCurrency,
  formatPercent,
  formatQuantity,
  formatSignedCurrency,
  formatSymbol,
} from '@/utils/format';
import styles from './HoldingsView.module.css';

const ASSET_TYPES = ['Equity', 'ETF', 'Bond', 'Cash', 'Real Estate', 'Crypto', 'Other'];

export function HoldingsView({
  initialHoldings = [],
  accounts = [],
  fxRate,
  isSample = false,
  initialOpenAdd = false,
  onAddManualHolding,
  onDeleteManualHolding,
}) {
  const { displayCurrency } = usePreferences();
  const [search, setSearch] = useState('');
  const [brokerageFilter, setBrokerageFilter] = useState('ALL');
  const [accountFilter, setAccountFilter] = useState('ALL');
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

  const accountNames = useMemo(
    () => Array.from(new Set(summary.holdings.map((h) => h.accountName).filter(Boolean))),
    [summary.holdings]
  );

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
      if (accountFilter !== 'ALL' && h.accountName !== accountFilter) return false;
      if (currencyFilter !== 'ALL' && h.currency !== currencyFilter) return false;
      if (assetFilter !== 'ALL' && h.assetType !== assetFilter) return false;
      return true;
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortBy === 'ticker') return (a.ticker || '').localeCompare(b.ticker || '') * dir;
      if (sortBy === 'quantity') return (a.quantity - b.quantity) * dir;
      if (sortBy === 'gain') {
        return ((a.unrealizedGainDisplay ?? -Infinity) - (b.unrealizedGainDisplay ?? -Infinity)) * dir;
      }
      return (a.marketValueDisplay - b.marketValueDisplay) * dir;
    });
  }, [
    summary.holdings,
    search,
    brokerageFilter,
    accountFilter,
    currencyFilter,
    assetFilter,
    sortBy,
    sortDir,
  ]);

  const toggleSort = (col) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir(col === 'ticker' ? 'asc' : 'desc');
    }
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

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.h1}>Holdings</h1>
          <p className={styles.subtitle}>
            {filtered.length} of {summary.holdings.length} positions · Valued in {displayCurrency}
            {isSample ? ' (Sample Data)' : ''}
          </p>
        </div>

        <Button variant="primary" onClick={() => setModalOpen(true)}>
          <Plus size={15} />
          <span>Add Manual Holding</span>
        </Button>
      </header>

      <Card compact>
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

          <select
            aria-label="Filter by brokerage"
            className={styles.select}
            value={brokerageFilter}
            onChange={(e) => setBrokerageFilter(e.target.value)}
          >
            <option value="ALL">All Brokerages</option>
            {brokerages.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by account"
            className={styles.select}
            value={accountFilter}
            onChange={(e) => setAccountFilter(e.target.value)}
          >
            <option value="ALL">All Accounts</option>
            {accountNames.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by currency"
            className={styles.select}
            value={currencyFilter}
            onChange={(e) => setCurrencyFilter(e.target.value)}
          >
            <option value="ALL">CAD & USD</option>
            <option value="CAD">CAD Only</option>
            <option value="USD">USD Only</option>
          </select>

          <select
            aria-label="Filter by asset type"
            className={styles.select}
            value={assetFilter}
            onChange={(e) => setAssetFilter(e.target.value)}
          >
            <option value="ALL">All Asset Types</option>
            {ASSET_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch('');
              setBrokerageFilter('ALL');
              setAccountFilter('ALL');
              setCurrencyFilter('ALL');
              setAssetFilter('ALL');
            }}
          >
            Reset
          </Button>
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
                        className={styles.sortBtn}
                        onClick={() => toggleSort('ticker')}
                      >
                        Symbol <ArrowUpDown size={12} />
                      </button>
                    </th>
                    <th>Brokerage / Account</th>
                    <th>Type</th>
                    <th className={styles.num}>
                      <button
                        type="button"
                        className={styles.sortBtn}
                        onClick={() => toggleSort('quantity')}
                      >
                        Qty <ArrowUpDown size={12} />
                      </button>
                    </th>
                    <th className={styles.num}>Avg Cost</th>
                    <th className={styles.num}>Price</th>
                    <th className={styles.num}>
                      <button
                        type="button"
                        className={styles.sortBtn}
                        onClick={() => toggleSort('marketValue')}
                      >
                        Market Value ({displayCurrency}) <ArrowUpDown size={12} />
                      </button>
                    </th>
                    <th className={styles.num}>
                      <button
                        type="button"
                        className={styles.sortBtn}
                        onClick={() => toggleSort('gain')}
                      >
                        Unrealized P/L <ArrowUpDown size={12} />
                      </button>
                    </th>
                    <th className={styles.num}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((h) => (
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
                          <span className={styles.ticker}>
                            {formatSymbol(h.ticker)} <Badge tone="neutral">{h.currency}</Badge>
                          </span>
                        </Link>
                      </td>
                      <td>
                        <div className={styles.symbolCell}>
                          <span>{h.brokerageName}</span>
                          <span className={styles.secName}>{h.accountName}</span>
                        </div>
                      </td>
                      <td>
                        <Badge tone="blue">{h.assetType || 'Other'}</Badge>
                      </td>
                      <td className={`${styles.num} tabular-nums`}>{formatQuantity(h.quantity)}</td>
                      <td className={`${styles.num} tabular-nums`}>
                        {h.costBasisReliable ? (
                          formatCurrency(h.averageCost, h.currency)
                        ) : (
                          <span className={styles.muted}>Unavailable</span>
                        )}
                      </td>
                      <td className={`${styles.num} tabular-nums`}>
                        {h.currentPrice !== null
                          ? formatCurrency(h.currentPrice, h.currency)
                          : '—'}
                      </td>
                      <td className={`${styles.num} tabular-nums`}>
                        <div>{formatCurrency(h.marketValueDisplay, displayCurrency)}</div>
                        {h.currency !== displayCurrency && (
                          <div className={styles.secName}>
                            {formatCurrency(h.marketValueNative, h.currency, { showCode: true })}
                          </div>
                        )}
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
                              ? `(${formatPercent(h.unrealizedGainPct, { signed: true, decimals: 1 })})`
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
                          <span className={styles.muted}>{h.source}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className={styles.mobileList}>
              {filtered.map((h) => (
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
                    <Badge tone="blue">{h.assetType || 'Other'}</Badge>
                  </div>

                  <div className={styles.mobileGrid}>
                    <div>
                      <span className={styles.mobileLabel}>Market Value ({displayCurrency})</span>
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
                          {formatSignedCurrency(h.unrealizedGainNative, h.currency)}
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
                        {h.costBasisReliable ? formatCurrency(h.averageCost, h.currency) : '—'} /{' '}
                        {h.currentPrice !== null ? formatCurrency(h.currentPrice, h.currency) : '—'}
                      </span>
                    </div>
                  </div>
                </article>
              ))}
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
