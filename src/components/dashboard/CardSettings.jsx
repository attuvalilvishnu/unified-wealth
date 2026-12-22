'use client';

import { PillSwitch } from '@/components/common/PillSwitch';
import { CARD_SIZES, DASHBOARD_SECTIONS } from '@/lib/portfolio/dashboardLayout';
import styles from './CustomizeDashboard.module.css';

/** The size of one Dashboard card and its own settings, in the layout window. */
export function CardSettings({ id, size, options, onSize, onOption }) {
  const section = DASHBOARD_SECTIONS.find((item) => item.id === id);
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
          {option.type === 'multi' ? (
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
