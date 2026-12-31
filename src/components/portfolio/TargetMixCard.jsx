'use client';

import { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { Modal } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { investedBySymbol, MAX_TARGETS, normalizeTargetMix, planNewMoney } from '@/lib/portfolio/targetMix';
import { useSymbolSearch } from '@/lib/market/useSymbolSearch';
import { formatCurrency, formatPercent, formatSymbol } from '@/utils/format';
import styles from './TargetMixCard.module.css';

const pct = (value) => formatPercent(value, { decimals: 1 });

function TargetMixForm({ values, targetMix, onSave, onClose }) {
  const invested = Array.from(values.values()).reduce((sum, value) => sum + value, 0);
  const suggestions = Array.from(values).sort((a, b) => b[1] - a[1]);
  // Starts from the largest investments as they are now.
  const [rows, setRows] = useState(() =>
    targetMix.length > 0
      ? targetMix.map((item) => ({ ...item, pct: String(item.pct) }))
      : suggestions
          .slice(0, 5)
          .map(([symbol, value]) => ({ symbol, pct: String(Math.floor((value / invested) * 100)) }))
          .filter((row) => Number(row.pct) > 0)
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The symbol box being typed in, looked up with the app's stock and fund search
  const [symbolQuery, setSymbolQuery] = useState('');
  const symbolSearch = useSymbolSearch(symbolQuery);
  const held = new Set(suggestions.map(([symbol]) => symbol));
  const onlineSymbols = (symbolSearch.results || []).filter(
    (r) => !held.has(r.symbol) && !held.has(formatSymbol(r.symbol))
  );

  const filled = rows.filter((row) => row.symbol.trim() || Number(row.pct) > 0);
  const total = filled.reduce((sum, row) => sum + (Number(row.pct) || 0), 0);
  const change = (index, patch) =>
    setRows((all) => all.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const save = async (mix) => {
    setError('');
    if (!mix) {
      setError(
        total > 100
          ? `Together that is ${pct(total)}. It can be at most 100%.`
          : 'Give each investment a different symbol and a share above 0%.'
      );
      return;
    }
    setBusy(true);
    try {
      await onSave(mix);
      onClose();
    } catch (err) {
      setError(err?.message || 'Could not save your target.');
      setBusy(false);
    }
  };

  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        save(normalizeTargetMix(filled));
      }}
    >
      <datalist id="target-mix-symbols">
        {suggestions.map(([symbol]) => (
          <option key={symbol} value={symbol} />
        ))}
        {onlineSymbols.map((r) => (
          <option key={`s-${r.symbol}`} value={r.symbol} label={r.name} />
        ))}
      </datalist>
      {rows.map((row, index) => (
        <div key={index} className={styles.formRow}>
          <input
            className={styles.input}
            aria-label={`Investment ${index + 1}`}
            list="target-mix-symbols"
            placeholder="Symbol, such as XEQT"
            value={row.symbol}
            onFocus={(event) => setSymbolQuery(event.target.value)}
            onChange={(event) => {
              change(index, { symbol: event.target.value.toUpperCase() });
              setSymbolQuery(event.target.value);
            }}
          />
          <span className={styles.pctField}>
            <input
              className={styles.input}
              aria-label={`Target for ${row.symbol || `investment ${index + 1}`} in percent`}
              type="number"
              inputMode="decimal"
              min="0"
              max="100"
              step="any"
              value={row.pct}
              onChange={(event) => change(index, { pct: event.target.value })}
            />
            <span aria-hidden="true">%</span>
          </span>
          <button
            type="button"
            className={styles.remove}
            aria-label={`Remove ${row.symbol || `investment ${index + 1}`}`}
            onClick={() => setRows((all) => all.filter((_, i) => i !== index))}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      ))}
      <div className={styles.formFoot}>
        <Button
          size="sm"
          disabled={rows.length >= MAX_TARGETS}
          onClick={() => setRows((all) => [...all, { symbol: '', pct: '' }])}
        >
          <Plus size={14} aria-hidden="true" />
          <span>Add investment</span>
        </Button>
        <span className={`${total > 100 ? styles.error : styles.note} tabular-nums`}>
          Total {pct(total)}
          {total < 100 && ` · ${pct(100 - total)} open`}
        </span>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <div className={styles.formFoot}>
        {targetMix.length > 0 ? (
          <Button disabled={busy} onClick={() => save([])}>
            Remove target
          </Button>
        ) : (
          <span />
        )}
        <Button type="submit" variant="primary" disabled={busy || filled.length === 0}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  );
}

/** A saved mix (Compare mixes) as a target: its funds as the holdings name them. */
export function savedMixTarget(mix) {
  return (
    normalizeTargetMix(
      (mix?.rows || []).map((row) => ({ symbol: formatSymbol(row.symbol), pct: Number(row.weight) }))
    ) || []
  );
}

/**
 * Where new money should go to get closer to the mix the user wants: their own target, or a
 * mix saved in Compare mixes (`savedMixes`), the one My plan uses (`planMixId`) first.
 */
export function TargetMixCard({ holdings, currency, savedMixes = [], planMixId = null }) {
  const { targetMix, setTargetMix } = usePreferences();
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState('1000');
  // The target picked; until one is, the mix My plan uses, else the member's own
  const [picked, setPicked] = useState(null);
  const planMix = savedMixes.find((m) => m.id === planMixId) || null;
  const choice =
    (picked && (picked === 'own' || savedMixes.some((m) => m.id === picked)) && picked) ||
    (planMix ? planMix.id : 'own');
  const chosenMix = choice === 'own' ? null : savedMixes.find((m) => m.id === choice);
  const mix = useMemo(
    () => (chosenMix ? savedMixTarget(chosenMix) : targetMix),
    [chosenMix, targetMix]
  );
  const values = useMemo(() => investedBySymbol(holdings), [holdings]);
  const plan = useMemo(() => planNewMoney({ mix, values, amount }), [mix, values, amount]);
  if (values.size === 0) return null;
  const hasTarget = mix.length > 0;
  const own = choice === 'own';
  const targets = [
    { value: 'own', label: 'Your target mix' },
    ...savedMixes.map((m) => ({
      value: m.id,
      label: m.id === planMixId ? `${m.name} (in My plan)` : m.name,
    })),
  ];
  const money = (value) => formatCurrency(value, currency, { decimals: 0 });

  return (
    <Card
      title="Where to put new money"
      subtitle={
        hasTarget
          ? undefined
          : 'Set the mix you want, such as 60% XEQT, or pick a mix saved in Compare mixes, and see what to buy next.'
      }
      actions={
        own && (
          <Button size="sm" pill onClick={() => setEditing(true)}>
            {hasTarget ? 'Edit target' : 'Set target'}
          </Button>
        )
      }
    >
      {savedMixes.length > 0 && (
        <div className={styles.target}>
          <FilterPillDropdown
            prefix="Aim for:"
            ariaLabel="Aim for"
            value={choice}
            options={targets}
            onChange={setPicked}
            align="left"
          />
        </div>
      )}
      {hasTarget && (
        <>
          <label className={styles.amount}>
            <span>Money to invest ({currency})</span>
            <input
              className={styles.input}
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
          <table className={`${styles.table} tabular-nums`}>
            <thead>
              <tr>
                <th scope="col">Investment</th>
                <th scope="col">Now</th>
                <th scope="col">Target</th>
                <th scope="col">Buy</th>
              </tr>
            </thead>
            <tbody>
              {plan.rows.map((row) => (
                <tr key={row.symbol}>
                  <th scope="row">{row.symbol}</th>
                  <td>{pct(row.nowPct)}</td>
                  <td>{pct(row.targetPct)}</td>
                  <td className={row.buy > 0 ? styles.buy : styles.none}>
                    {row.buy > 0 ? money(row.buy) : '—'}
                  </td>
                </tr>
              ))}
              {plan.rest > 0 && (
                <tr>
                  <th scope="row">Anything else</th>
                  <td />
                  <td />
                  <td className={styles.buy}>{money(plan.rest)}</td>
                </tr>
              )}
            </tbody>
          </table>
          <p className={styles.note}>Shares are of your investments, without cash. Nothing is sold.</p>
        </>
      )}
      <Modal open={editing} onClose={() => setEditing(false)} title="Your target mix">
        <TargetMixForm
          values={values}
          targetMix={targetMix}
          onSave={setTargetMix}
          onClose={() => setEditing(false)}
        />
      </Modal>
    </Card>
  );
}
