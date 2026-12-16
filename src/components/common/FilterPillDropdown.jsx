'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import styles from './FilterPillDropdown.module.css';

/**
 * Reusable pill-style dropdown matching the Blossom/Portfolio "Showing: ..." selector.
 * `options` is an array of { value, label, count? }.
 */
export function FilterPillDropdown({
  prefix = '',
  value,
  options = [],
  onChange,
  ariaLabel = 'Filter options',
  align = 'right',
  isActive = null,
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    const onMouseDown = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) {
        setOpen(false);
      }
    };

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const currentOpt = options.find((o) => o.value === value) || options[0];
  const activeState = isActive !== null ? isActive : value !== 'ALL';

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        className={`${styles.btn} ${activeState ? styles.btnActive : ''}`}
        onClick={() => setOpen((v) => !v)}
      >
        {prefix && <span className={styles.prefix}>{prefix}</span>}
        <span className={styles.current}>{currentOpt?.label ?? value}</span>
        <ChevronDown
          size={15}
          className={`${styles.chevron} ${open ? styles.chevronOpen : ''}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className={`${styles.menu} ${align === 'left' ? styles.menuLeft : styles.menuRight}`}
        >
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={String(opt.value)}
                type="button"
                role="option"
                aria-selected={selected}
                className={`${styles.option} ${selected ? styles.optionActive : ''}`}
                onClick={() => {
                  onChange?.(opt.value);
                  setOpen(false);
                }}
              >
                <span className={styles.optionLeft}>
                  <span>{opt.label}</span>
                  {opt.count !== undefined && opt.count !== null && (
                    <span className={`${styles.countBadge} tabular-nums`}>{opt.count}</span>
                  )}
                </span>
                {selected && <Check size={14} className={styles.checkIcon} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
