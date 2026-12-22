'use client';

import { PillSwitch } from '@/components/common/PillSwitch';
import { ChevronDown } from 'lucide-react';
import { useBrokerageLabel } from '@/components/layout/PreferencesContext';
import { buildAccountOptions } from '@/lib/portfolio/accountLabel';
import { CARD_SIZES, sectionOf } from '@/lib/portfolio/dashboardLayout';
import styles from './CustomizeDashboard.module.css';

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
        />
      </div>
      {section.options.map((option) => (
        <div key={option.key} className={styles.setting}>
          <span className={styles.settingLabel}>{option.label}</span>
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
              onChange={(value) => onOption(option.key, value || null)}
              choices={[
                ['', 'Largest holding'],
                ...[...new Set([...(options[option.key] ? [options[option.key]] : []), ...symbols])].map(
                  (symbol) => [symbol, symbol]
                ),
              ]}
            />
          ) : option.type === 'multi' ? (
            <div className={styles.multi} role="group" aria-label={`${option.label} in ${section.label}`}>
              {option.choices.map(([value, label]) => {
                const picked = options[option.key];
                const on = picked.includes(value);
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={on}
                    // At least one stays.
                    disabled={on && picked.length === 1}
                    className={`${styles.multiOption} ${on ? styles.multiOn : ''}`}
                    onClick={() =>
                      onOption(
                        option.key,
                        option.choices
                          .map(([v]) => v)
                          .filter((v) => (v === value ? !on : picked.includes(v)))
                      )
                    }
                  >
                    {label}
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
            />
          )}
        </div>
      ))}
    </div>
  );
}
