'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { PillSwitch } from '@/components/common/PillSwitch';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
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
  return heldValues(row.data).length > 0
    ? { label: 'Manual, not updated', tone: 'muted' }
    : { label: 'No reader', tone: 'bad' };
}

/** A reader covers the fund: reading it again can change its values. */
const hasReader = (row) => row.status !== 'no_reader';

/**
 * Auto-read: its values are read from the fund company's file. (Yahoo's values are live on the fund
 * page and never kept, so they don't make a fund auto-read and aren't listed here.)
 */
export const isAuto = (row) => hasReader(row);

const KINDS = [
  ['all', 'All'],
  ['auto', 'Auto-read'],
  ['manual', 'Manual'],
];

// Each value shown, and the keys it is kept under
const VALUE_LABELS = [
  ['MER', ['merPct']],
  ['Management fee', ['managementFeePct']],
  ['Countries', ['geographicAllocation']],
  ['Sectors', ['sectorAllocation']],
  ['Funds inside', ['underlyingEtfs']],
  ['Top holdings', ['topHoldings']],
  ['Fund size', ['aumLabel']],
  ['Payout', ['dividendFrequency']],
  ['Description', ['description']],
];

const present = (value) =>
  value !== null && value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0);

/** The names of the values a row holds, e.g. ['Fees', 'Countries']. */
export function heldValues(data) {
  return VALUE_LABELS.filter(([, keys]) => keys.some((key) => present(data?.[key]))).map(([label]) => label);
}

/**
 * The values a row keeps, by where they come from: its reader's last read, or entered by hand:
 * { auto, typed }. Without a reader, all are typed.
 */
export function valueSources(row) {
  const data = row.data || {};
  const read = new Set(hasReader(row) ? data.autoFields || [] : []);
  const auto = [];
  const typed = [];
  for (const [label, keys] of VALUE_LABELS) {
    const held = keys.filter((key) => present(data[key]));
    if (held.some((key) => read.has(key))) auto.push(label);
    else if (held.length > 0) typed.push(label);
  }
  return { auto, typed };
}

/** Manual: at least one of its values is entered by hand (a fund can be both auto-read and manual). */
export const isManual = (row) => valueSources(row).typed.length > 0;

/**
 * The tags the All tab shows: Auto, Manual, or both for a fund read partly automatically.
 */
export function tagsOf(row) {
  const tags = [];
  if (isAuto(row)) tags.push({ label: 'Auto', tone: 'good' });
  if (isManual(row)) tags.push({ label: 'Manual', tone: 'muted' });
  if (tags.length === 0) tags.push({ label: 'Needs values', tone: 'warn' });
  return tags;
}

/**
 * The lines that say what a row holds: what is fetched automatically, and what is entered by hand.
 * Auto-read tab: only the first; Manual tab: only the second; All: both, each on its own line.
 */
export function valuesLines(row, kind) {
  const { auto, typed } = valueSources(row);
  const missing = row.missing?.length > 0 && `missing ${row.missing.join(', ').toLowerCase()}`;
  const autoLine = [auto.length > 0 && `Auto: ${auto.join(', ')}`, missing].filter(Boolean).join(' · ');
  const checked = row.data?.checkedOn ? ` · checked ${dateOf(row.data.checkedOn)}` : '';
  const manualLine = typed.length > 0 ? `Manual: ${typed.join(', ')}${checked}` : '';
  const lines = kind === 'auto' ? [autoLine] : kind === 'manual' ? [manualLine] : [autoLine, manualLine];
  const shown = lines.filter(Boolean);
  return shown.length > 0 ? shown : ['Nothing yet'];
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

// The values the admin can enter by hand (the server checks them again)
const EDIT_FIELDS = [
  ['managementFeePct', 'Management fee'],
  ['merPct', 'MER'],
  ['dividendFrequency', 'Payout'],
  ['geographicAllocation', 'Countries'],
  ['description', 'Description'],
];
const PAYOUT_OPTIONS = [
  { value: '', label: 'Not set' },
  { value: 'Monthly', label: 'Monthly' },
  { value: 'Quarterly', label: 'Quarterly' },
  { value: 'Twice a year', label: 'Twice a year' },
  { value: 'Annual', label: 'Annual' },
];

/** The values of a row that can be entered by hand: those its reader doesn't fill. */
export function editableOf(row) {
  const read = hasReader(row) ? row.data?.autoFields || [] : [];
  return EDIT_FIELDS.filter(([key]) => !read.includes(key));
}

/**
 * Edit is for funds with hand-entered values: one no reader covers, or one with values entered
 * by hand next to what its reader fills. A fund read automatically, and nothing else, has none.
 */
export const canEdit = (row) => editableOf(row).length > 0 && (!hasReader(row) || valueSources(row).typed.length > 0);

/** "Canada 60\nUnited States 40" ↔ [{ name, weightPct }] */
const countriesText = (list) => (Array.isArray(list) ? list.map((c) => `${c.name} ${c.weightPct}`).join('\n') : '');
export function parseCountries(text) {
  return String(text || '')
    .split('\n')
    .map((line) => /^(.+?)\s+(\d+(?:\.\d+)?)\s*%?$/.exec(line.trim()))
    .filter(Boolean)
    .map((m) => ({ name: m[1].trim(), weightPct: Number(m[2]) }));
}

/**
 * The admin's form for a fund's manual values: each one checked on the fund company's own page
 * first. Saving keeps them with today's date; an empty box clears that value.
 */
function EditValues({ row, busy, onCancel, onSave }) {
  const fields = editableOf(row);
  const data = row.data || {};
  const [form, setForm] = useState(() => ({
    managementFeePct: data.managementFeePct ?? '',
    merPct: data.merPct ?? '',
    dividendFrequency: data.dividendFrequency || '',
    geographicAllocation: countriesText(data.geographicAllocation),
    description: data.description || '',
  }));
  const set = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));
  const shown = new Set(fields.map(([key]) => key));

  const save = (event) => {
    event.preventDefault();
    const values = {};
    for (const key of shown) {
      if (key === 'geographicAllocation') values[key] = parseCountries(form[key]);
      else if (key === 'managementFeePct' || key === 'merPct') values[key] = form[key] === '' ? null : Number(form[key]);
      else values[key] = form[key];
    }
    onSave(values);
  };

  return (
    <form className={styles.fundEdit} onSubmit={save}>
      <p className={styles.fundEditNote}>
        Check each value on the fund company&apos;s own page first. An empty box clears that value.
      </p>
      <div className={styles.fundEditGrid}>
        {shown.has('managementFeePct') && (
          <label className={styles.fundEditField}>
            <span>Management fee (%)</span>
            <input type="number" step="0.01" min="0" max="3" value={form.managementFeePct} onChange={set('managementFeePct')} />
          </label>
        )}
        {shown.has('merPct') && (
          <label className={styles.fundEditField}>
            <span>MER (%)</span>
            <input type="number" step="0.01" min="0" max="3" value={form.merPct} onChange={set('merPct')} />
          </label>
        )}
        {shown.has('dividendFrequency') && (
          <div className={styles.fundEditField}>
            <span>Payout</span>
            <FilterPillDropdown
              value={form.dividendFrequency}
              options={PAYOUT_OPTIONS}
              onChange={(value) => setForm((prev) => ({ ...prev, dividendFrequency: value }))}
              ariaLabel="How often it pays"
              align="left"
            />
          </div>
        )}
      </div>
      {shown.has('geographicAllocation') && (
        <label className={styles.fundEditField}>
          <span>Countries, one per line with its %</span>
          <textarea rows={4} value={form.geographicAllocation} onChange={set('geographicAllocation')} placeholder={'Canada 60\nUnited States 40'} />
        </label>
      )}
      {shown.has('description') && (
        <label className={styles.fundEditField}>
          <span>Description</span>
          <textarea rows={3} maxLength={1000} value={form.description} onChange={set('description')} />
        </label>
      )}
      <div className={styles.fundEditButtons}>
        <Button type="submit" variant="primary" size="sm" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
        <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * Where a row's automatic values come from: its reader's file and date. Not in the Manual tab, and
 * nothing for a fund no reader covers (its manual values already say they are manual).
 */
export function sourceOf(row, kind) {
  if (!hasReader(row) || kind === 'manual' || !row.source_label) return null;
  return `${row.source_label}${row.source_date ? `, ${dateOf(row.source_date)}` : ''}`;
}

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
  // The fund whose manual values are being checked and entered
  const [editing, setEditing] = useState(null);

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
      } else if (method === 'PATCH') {
        setEditing(null);
        setMessage({ text: `${formatSymbol(body.symbol)}: saved, checked today.` });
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
    const inKind = (row) => kind === 'all' || (kind === 'auto' ? isAuto(row) : isManual(row));
    return rows.filter((row) => inKind(row) && (!text || row.symbol.includes(text)));
  }, [rows, query, kind]);

  const autoCount = rows.filter(isAuto).length;
  const manualCount = rows.filter(isManual).length;
  const bothCount = rows.filter((row) => isAuto(row) && isManual(row)).length;
  const failedCount = rows.filter((row) => row.status === 'failed').length;
  const summary = [
    `${rows.length} ${rows.length === 1 ? 'fund' : 'funds'}`,
    `${autoCount} auto-read`,
    `${manualCount} manual${bothCount > 0 ? ` (${bothCount} both)` : ''}`,
    failedCount > 0 && `${failedCount} failed`,
  ]
    .filter(Boolean)
    .join(' · ');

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
          <p className={styles.fundSummary}>{summary}</p>
          <ul className={styles.fundList}>
            {shown.map((row) => {
              const manualTab = kind === 'manual';
              const meta = [
                sourceOf(row, kind),
                // When the company file was last read: nothing is read for a fund without a reader
                !manualTab && hasReader(row) && row.checked_at && `checked ${dateOf(row.checked_at)}`,
                row.asked_by?.length > 0 && `${row.asked_by.length} asked`,
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <li key={row.symbol} className={styles.fundRow}>
                  <div className={styles.fundHead}>
                    <Link href={`/positions/${encodeURIComponent(row.symbol)}`} className={styles.fundSymbol}>
                      {formatSymbol(row.symbol)}
                    </Link>
                    {/* Tags only in All: the other tabs already say which kind */}
                    {kind === 'all' &&
                      tagsOf(row).map((tag) => (
                        <span key={tag.label} className={`${styles.fundStatus} ${styles[`fundStatus_${tag.tone}`]}`}>
                          {tag.label}
                        </span>
                      ))}
                  </div>
                  <div className={styles.fundBody}>
                    {valuesLines(row, kind).map((line) => (
                      <span key={line} className={styles.fundMissing}>
                        {line}
                      </span>
                    ))}
                    {meta && <span className={styles.fundMeta}>{meta}</span>}
                    {!manualTab && row.last_error && row.status !== 'no_reader' && (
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
                        {/* Only a fund company's file can be read again (Yahoo is live); never in the Manual tab */}
                        {hasReader(row) && !manualTab && (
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
                        {/* Values entered by hand: not in the Auto-read tab, and only those no reader fills */}
                        {kind !== 'auto' && canEdit(row) && (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={Boolean(busy)}
                            onClick={() => setEditing(editing === row.symbol ? null : row.symbol)}
                            aria-label={`Edit ${formatSymbol(row.symbol)}`}
                            aria-expanded={editing === row.symbol}
                          >
                            Edit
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
                  {editing === row.symbol && kind !== 'auto' && (
                    <EditValues
                      row={row}
                      busy={busy === row.symbol}
                      onCancel={() => setEditing(null)}
                      onSave={(values) => send(row.symbol, { symbol: row.symbol, values }, 'PATCH')}
                    />
                  )}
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
