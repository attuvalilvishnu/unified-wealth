'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { PillSwitch } from '@/components/common/PillSwitch';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { useSymbolSearch } from '@/lib/market/useSymbolSearch';
import addStyles from '@/components/analyse/StockAnalyseClient.module.css';
import { formatShortDate, formatSymbol } from '@/utils/format';
import styles from './AdminView.module.css';

/** What each row's status means, in words. */
export function statusOf(row) {
  if (row.status === 'ok') return { label: 'Auto-updated', tone: 'good' };
  if (row.status === 'partial') return { label: 'Partly filled', tone: 'warn' };
  if (row.status === 'failed') return { label: 'Failed', tone: 'bad' };
  if (row.status === 'waiting') return { label: 'Waiting', tone: 'muted' };
  return Object.keys(row.data || {}).length > 0
    ? { label: 'Typed in, not updated', tone: 'muted' }
    : { label: 'No reader', tone: 'bad' };
}

/** Manual: no reader covers the fund's company, so its values change only by hand. */
export const isManual = (row) => row.status === 'no_reader';

const KINDS = [
  ['all', 'All'],
  ['auto', 'Auto-read'],
  ['manual', 'Manual'],
];

const VALUE_LABELS = [
  ['Fees', (v) => Number.isFinite(v.merPct) || Number.isFinite(v.managementFeePct)],
  ['Countries', (v) => v.geographicAllocation?.length > 0],
  ['Sectors', (v) => v.sectorAllocation?.length > 0],
  ['Funds inside', (v) => v.underlyingEtfs?.length > 0],
  ['Top holdings', (v) => v.topHoldings?.length > 0],
  ['Fund size', (v) => Boolean(v.aumLabel)],
  ['Payout', (v) => Boolean(v.dividendFrequency)],
  ['Description', (v) => Boolean(v.description)],
];

/** The names of the values a row holds, e.g. ['Fees', 'Countries']. */
export function heldValues(data) {
  return VALUE_LABELS.filter(([, has]) => has(data || {})).map(([label]) => label);
}

/**
 * "Add a symbol" with its Add button and suggestions: the same box and search as Compare's.
 * `onAdd({ ticker, name })` gets the pick, or the first suggestion for what was typed; the
 * symbols in `added` are left out of the suggestions.
 */
function AddSymbol({ onAdd, disabled, added = [] }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const search = useSymbolSearch(text, open);
  // A fund already in the list is not offered again
  const found = search.results || [];
  const results = found.filter((item) => !added.includes(String(item.symbol).toUpperCase()));
  const allAdded = found.length > 0 && results.length === 0;

  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => {
      if (!wrapRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  const add = (item) => {
    setText('');
    setOpen(false);
    onAdd(item);
  };

  return (
    <div className={`${addStyles.addControlWrap} ${styles.fundAdd}`} ref={wrapRef}>
      <form
        className={addStyles.searchForm}
        onSubmit={(event) => {
          event.preventDefault();
          const typed = text.trim();
          if (!typed) return;
          const first = results[0];
          // What was typed only when the search could not be reached
          if (first) add({ ticker: first.symbol, name: first.name });
          else if (search.results === null && !added.includes(typed.toUpperCase())) add({ ticker: typed.toUpperCase(), name: null });
        }}
      >
        <Search size={15} className={addStyles.searchIcon} aria-hidden="true" />
        <input
          type="text"
          className={addStyles.searchInput}
          placeholder="Add a symbol"
          aria-label="Add a fund by symbol"
          value={text}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setText(event.target.value);
            setOpen(true);
          }}
        />
        <button type="submit" className={addStyles.addBtn} disabled={disabled || !text.trim()}>
          <Plus size={14} aria-hidden="true" />
          <span>Add</span>
        </button>
      </form>
      {open && search.typed !== '' && (results.length > 0 || search.searching || search.searched) && (
        <div className={addStyles.suggestionsMenu} role="listbox" aria-label="Symbol suggestions">
          {search.searching && <div className={addStyles.groupHeading}>Searching…</div>}
          {search.searched && results.length === 0 && (
            <div className={addStyles.groupHeading}>{allAdded ? 'Already in the list' : 'Nothing found'}</div>
          )}
          {results.length > 0 && (
            <div className={addStyles.suggestionGroup}>
              {results.map((item) => (
                <button
                  key={item.symbol}
                  type="button"
                  role="option"
                  aria-selected={false}
                  className={addStyles.suggestionOption}
                  onClick={() => add({ ticker: item.symbol, name: item.name })}
                >
                  <div className={addStyles.suggestionLeft}>
                    <InstrumentLogo symbol={item.symbol} securityName={item.name} size={24} />
                    <span className={addStyles.suggestionSym}>{formatSymbol(item.symbol)}</span>
                    <span className={addStyles.suggestionName}>{item.name}</span>
                  </div>
                  {item.exchange && <span className={addStyles.suggestionMeta}>{item.exchange}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const dateOf = (value) => (value ? formatShortDate(String(value).slice(0, 10)) : null);

/**
 * Every fund in the fund_details table: the values Yahoo doesn't give, read from the fund
 * companies every two weeks (1st and 15th). The admin can find a fund by its symbol, read it again
 * now, read all, add one with the app's search, or delete one. Shows only fund symbols and their
 * public details.
 */
export function FundDetailsCard({ rows: initialRows = [] }) {
  const [rows, setRows] = useState(initialRows);
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState(null);
  const [query, setQuery] = useState('');
  const [confirming, setConfirming] = useState(null);
  const [kind, setKind] = useState('all');

  const send = async (key, body, method = 'POST') => {
    setBusy(key);
    setMessage(null);
    try {
      const res = await fetch('/api/admin/fund-details', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not read the fund. Try again.');
      setRows(data.rows || []);
      if (method === 'DELETE') {
        setConfirming(null);
        setMessage({ text: `Deleted ${formatSymbol(body.symbol)}.` });
      } else if (body.symbol) {
        const row = (data.rows || []).find((item) => item.symbol === body.symbol);
        if (row) setMessage({ text: `${formatSymbol(row.symbol)}: ${statusOf(row).label.toLowerCase()}.` });
      }
    } catch (err) {
      setMessage({ text: err.message, error: true });
    } finally {
      setBusy(null);
    }
  };

  const pick = (item) => {
    if (item?.ticker) send(item.ticker, { symbol: String(item.ticker).toUpperCase(), issuer: item.name || null });
  };

  const addedSymbols = useMemo(() => rows.map((row) => row.symbol), [rows]);
  const shown = useMemo(() => {
    const text = query.trim().toUpperCase();
    return rows.filter(
      (row) =>
        (kind === 'all' || (kind === 'manual') === isManual(row)) && (!text || row.symbol.includes(text))
    );
  }, [rows, query, kind]);

  const counts = rows.reduce((acc, row) => {
    const { label } = statusOf(row);
    acc[label] = (acc[label] || 0) + 1;
    return acc;
  }, {});

  return (
    <Card
      title="Fund details"
      subtitle="What Yahoo doesn't give, read from the fund companies every 2 weeks (1st and 15th)."
      actions={
        <div className={styles.fundActions}>
          <AddSymbol onAdd={pick} disabled={Boolean(busy)} added={addedSymbols} />
          {/* Only the auto-read funds can be read again */}
          {kind === 'auto' && (
            <Button variant="secondary" size="sm" disabled={Boolean(busy)} onClick={() => send('all', { all: true })}>
              {busy === 'all' ? 'Reading…' : 'Refresh all'}
            </Button>
          )}
        </div>
      }
    >
      {message && (
        <p className={message.error ? styles.fundError : styles.fundNote} role={message.error ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}
      {rows.length === 0 ? (
        <p className={styles.empty}>No funds yet.</p>
      ) : (
        <>
          <div className={styles.toolbar}>
            <PillSwitch label="Show funds" value={kind} options={KINDS} onChange={setKind} />
            <label className={styles.search}>
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search by symbol"
                aria-label="Search funds"
              />
            </label>
          </div>
          <p className={styles.fundSummary}>
            {Object.entries(counts)
              .map(([label, count]) => `${count} ${label.toLowerCase()}`)
              .join(' · ')}
          </p>
          <ul className={styles.fundList}>
            {shown.map((row) => {
              const status = statusOf(row);
              const held = heldValues(row.data);
              return (
                <li key={row.symbol} className={styles.fundRow}>
                  <div className={styles.fundHead}>
                    <Link href={`/positions/${encodeURIComponent(row.symbol)}`} className={styles.fundSymbol}>
                      {formatSymbol(row.symbol)}
                    </Link>
                    <span className={`${styles.fundStatus} ${styles[`fundStatus_${status.tone}`]}`}>{status.label}</span>
                  </div>
                  <div className={styles.fundBody}>
                    <span className={styles.fundMissing}>
                      {held.length ? held.join(', ') : 'Nothing yet'}
                      {row.missing?.length > 0 && ` · missing ${row.missing.join(', ').toLowerCase()}`}
                    </span>
                    <span className={styles.fundMeta}>
                      {[
                        row.source_label && `${row.source_label}${row.source_date ? `, ${dateOf(row.source_date)}` : ''}`,
                        row.checked_at && `checked ${dateOf(row.checked_at)}`,
                        row.asked_by?.length > 0 && `${row.asked_by.length} asked`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    {row.last_error && row.status !== 'no_reader' && (
                      <span className={styles.fundError}>{row.last_error}</span>
                    )}
                  </div>
                  <span className={styles.fundButtons}>
                    {confirming === row.symbol ? (
                      <>
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={Boolean(busy)}
                          onClick={() => send(row.symbol, { symbol: row.symbol }, 'DELETE')}
                        >
                          {busy === row.symbol ? 'Deleting…' : 'Delete for good'}
                        </Button>
                        <Button variant="secondary" size="sm" disabled={Boolean(busy)} onClick={() => setConfirming(null)}>
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <>
                        {/* A manual fund has no reader: reading it again changes nothing */}
                        {!isManual(row) && (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={Boolean(busy)}
                            onClick={() => send(row.symbol, { symbol: row.symbol })}
                            aria-label={`Refresh ${formatSymbol(row.symbol)}`}
                          >
                            {busy === row.symbol ? 'Reading…' : 'Refresh'}
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={Boolean(busy)}
                          onClick={() => setConfirming(row.symbol)}
                          aria-label={`Delete ${formatSymbol(row.symbol)}`}
                        >
                          Delete
                        </Button>
                      </>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          {shown.length === 0 && <p className={styles.empty}>No funds match.</p>}
        </>
      )}
    </Card>
  );
}
