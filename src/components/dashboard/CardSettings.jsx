'use client';

import { useState } from 'react';
import { PillSwitch } from '@/components/common/PillSwitch';
import { ChevronDown, Lock } from 'lucide-react';
import { useBrokerageLabel, usePreferences } from '@/components/layout/PreferencesContext';
import { SymbolSearchModal } from '@/components/layout/SymbolSearchModal';
import { loadQuotes } from '@/components/watchlist/useWatchlistRows';
import { quoteSymbolOf } from '@/lib/portfolio/dayChange';
import { formatSymbol } from '@/utils/format';
import { buildAccountOptions } from '@/lib/portfolio/accountLabel';
import { CARD_SIZES, columnsOf, rankedColumn, sectionOf } from '@/lib/portfolio/dashboardLayout';
import styles from './CustomizeDashboard.module.css';

// The choice that opens a search for any stock or ETF.
const SEARCH = '__search';

/** A list to pick from, styled like the rest of the window. */
function Select({ label, value, onChange, choices }) {
  return (
    <span className={styles.select}>
      <select aria-label={label} value={value ?? ''} onChange={(event) => onChange(event.target.value)}>
        {choices.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
      <ChevronDown size={14} aria-hidden="true" />
    </span>
  );
}

/** The size of one Dashboard card and its own settings, in the layout window. */
export function CardSettings({ id, size, options, onSize, onOption, accounts = [], symbols = [] }) {
  const section = sectionOf(id);
  const brokerageLabel = useBrokerageLabel();
  const sizes = CARD_SIZES.filter((item) => section.sizes.includes(item.id));
  // Without a portfolio there is no largest holding to fall back on.
  const generic = usePreferences().user?.hasPortfolio === false;
  // The option a search is open for, and what it found.
  const [searching, setSearching] = useState(null);
  const [found, setFound] = useState(null);
  const pick = async (key, item) => {
    const symbol = quoteSymbolOf(item) || String(item.ticker || '').trim().toUpperCase();
    if (!symbol) return;
    setFound({ key, text: `Looking up ${formatSymbol(symbol)}…` });
    try {
      const quote = (await loadQuotes([symbol]))[symbol];
      if (!quote && !symbols.includes(symbol)) {
        throw new Error(
          `No live price found for ${symbol}. Check the symbol, or add .TO for one listed in Toronto.`
        );
      }
      onOption(key, symbol);
      setFound(null);
    } catch (err) {
      setFound({ key, text: err?.message || 'Could not look that up.', error: true });
    }
  };
  return (
    // Pressing inside does not start dragging the card.
    <div className={styles.settings} onPointerDown={(event) => event.stopPropagation()}>
      <div className={styles.setting}>
        <span className={styles.settingLabel}>Width</span>
        <PillSwitch
          label={`Width of ${section.label}`}
          value={size}
          onChange={onSize}
          options={sizes.map((item) => [item.id, item.label])}
          className={styles.pills}
        />
      </div>
      {section.options.map((option) => (
        <div key={option.key} className={styles.settingBlock}>
          <div className={styles.setting}>
            <span className={styles.settingLabel}>
              {option.label}
              {option.hint && <small className={styles.settingHint}>{option.hint}</small>}
            </span>
            {option.type === 'account' ? (
              <Select
                label={`${option.label} in ${section.label}`}
                value={options[option.key]}
                onChange={(value) => onOption(option.key, value)}
                choices={[
                  ['all', 'All accounts'],
                  // One that is gone stays picked until another is.
                  ...(options[option.key] !== 'all' && !accounts.some((a) => a.id === options[option.key])
                    ? [[options[option.key], 'An account no longer here']]
                    : []),
                  // With the brokerage, as two accounts can have the same name.
                  ...buildAccountOptions(accounts, brokerageLabel).map((item) => [item.value, item.label]),
                ]}
              />
            ) : option.type === 'symbol' ? (
              <Select
                label={`${option.label} in ${section.label}`}
                value={options[option.key] ?? ''}
                onChange={(value) => {
                  if (value === SEARCH) {
                    setFound(null);
                    setSearching(option.key);
                    return;
                  }
                  setSearching(null);
                  onOption(option.key, value || null);
                }}
                choices={[
                  ['', generic ? 'Pick a stock or ETF' : 'Largest holding'],
                  ...[...new Set([...(options[option.key] ? [options[option.key]] : []), ...symbols])].map(
                    (symbol) => [symbol, symbol]
                  ),
                  [SEARCH, 'Search for a stock or ETF…'],
                ]}
              />
            ) : option.type === 'multi' ? (
              <div className={styles.multi} role="group" aria-label={`${option.label} in ${section.label}`}>
                {option.choices.map(([value, label]) => {
                  const picked = options[option.key];
                  // The column the list is ranked by stays on: tapping it only moves it last.
                  const locked = option.ranks && rankedColumn(id, options) === value;
                  const shown = option.ranks ? columnsOf(id, options) : picked;
                  const on = shown.includes(value);
                  // In order: tapped ones go last, each showing where it comes.
                  const next = option.ordered
                    ? locked
                      ? [...picked.filter((v) => v !== value), value]
                      : on
                        ? picked.filter((v) => v !== value)
                        : [...picked, value]
                    : option.choices.map(([v]) => v).filter((v) => (v === value ? !on : picked.includes(v)));
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={on}
                      aria-label={
                        option.ordered && on
                          ? `${shown.indexOf(value) + 1}. ${label}${locked ? ', ranked by this' : ''}`
                          : undefined
                      }
                      title={locked ? 'Ranked by this, so it always shows. Tap to move it last.' : undefined}
                      // At least one stays.
                      disabled={!locked && on && picked.length === 1 && picked[0] === value}
                      className={`${styles.multiOption} ${on ? styles.multiOn : ''} ${locked ? styles.multiLocked : ''}`}
                      onClick={() => onOption(option.key, next)}
                    >
                      {option.ordered && on && (
                        <span className={styles.multiPlace} aria-hidden="true">
                          {shown.indexOf(value) + 1}
                        </span>
                      )}
                      {label}
                      {locked && <Lock size={12} className={styles.multiLock} aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            ) : (
              <PillSwitch
                label={`${option.label} in ${section.label}`}
                value={options[option.key]}
                onChange={(value) => onOption(option.key, value)}
                options={option.choices}
                className={styles.pills}
              />
            )}
          </div>
          {option.ranks && rankedColumn(id, options) && (
            <p className={styles.note}>
              {option.choices.find(([v]) => v === rankedColumn(id, options))?.[1]} always shows, as the list is
              ranked by it. Tap it to move it last.
            </p>
          )}
          {searching === option.key && (
            <SymbolSearchModal
              inline
              open
              onClose={() => setSearching(null)}
              onSelect={(item) => pick(option.key, item)}
            />
          )}
          {searching === null && found?.key === option.key && (
            <p className={found.error ? styles.error : styles.note} role={found.error ? 'alert' : 'status'}>
              {found.text}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
