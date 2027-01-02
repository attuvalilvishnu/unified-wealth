'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import styles from './FilterPillDropdown.module.css';

/**
 * Reusable pill-style dropdown matching the Blossom/Portfolio "Showing: ..." selector.
 * Renders the menu in a viewport-clamped portal so parent overflow or narrow screens never clip it.
 */
export function FilterPillDropdown({
  prefix = '',
  value,
  options = [],
  onChange,
  ariaLabel = 'Filter options',
  align = 'right',
  isActive = null,
  compact = false,
  disabled = false,
  fullWidth = false,
  // On a phone: no prefix, and an option's `shortLabel` in place of its label, to save room.
  phoneShort = false,
  // In place of the chosen option's name on the pill (a menu of several filters: "Filter")
  label = null,
  // Stays open after a pick, for a menu of several filters
  keepOpen = false,
}) {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 12, minWidth: 210 });
  const wrapRef = useRef(null);
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  const tall = options.some((o) => o.heading);
  const updatePosition = useCallback(() => {
    if (!btnRef.current || typeof window === 'undefined') return;
    const rect = btnRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const menuWidth = Math.max(210, Math.min(rect.width + 40, vw - 24));
    const estHeight = Math.min(tall ? 460 : 300, options.length * 38 + 16);

    let left = align === 'left' ? rect.left : rect.right - menuWidth;
    left = Math.max(12, Math.min(left, vw - menuWidth - 12));

    let top = rect.bottom + 8;
    if (top + estHeight > vh - 12 && rect.top - estHeight - 8 > 12) {
      top = rect.top - estHeight - 8;
    }

    setMenuPos({ top, left, minWidth: Math.max(210, rect.width) });
  }, [align, options.length, tall]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    // A long list (like years) opens at the current choice.
    menuRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return undefined;

    const onMouseDown = (event) => {
      const inWrap = wrapRef.current && wrapRef.current.contains(event.target);
      const inMenu = menuRef.current && menuRef.current.contains(event.target);
      if (!inWrap && !inMenu) {
        setOpen(false);
      }
    };

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    const onReposition = () => updatePosition();

    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open, updatePosition]);

  const currentOpt = options.find((o) => o.value === value) || options[0];
  const activeState = isActive !== null ? isActive : value !== 'ALL';

  const menuEl = open ? (
    <div
      ref={menuRef}
      role="listbox"
      aria-label={ariaLabel}
      className={`${styles.menu} ${tall ? styles.menuTall : ''}`}
      style={{
        top: `${menuPos.top}px`,
        left: `${menuPos.left}px`,
        minWidth: `${menuPos.minWidth}px`,
      }}
    >
      {options.map((opt) => {
        // A section's name, in a menu of several filters
        if (opt.heading) {
          return (
            <div key={`h-${opt.heading}`} role="presentation" className={styles.heading}>
              {opt.heading}
            </div>
          );
        }
        const selected = opt.selected ?? opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="option"
            aria-selected={selected}
            className={`${styles.option} ${selected ? styles.optionActive : ''}`}
            onClick={() => {
              onChange?.(opt.value);
              if (!keepOpen) setOpen(false);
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
  ) : null;

  return (
    <div className={`${styles.wrap} ${fullWidth ? styles.wrapFull : ''}`} ref={wrapRef}>
      <button
        ref={btnRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        className={`${styles.btn} ${compact ? styles.btnCompact : ''} ${fullWidth ? styles.btnFull : ''} ${activeState ? styles.btnActive : ''}`}
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
      >
        {prefix && <span className={`${styles.prefix} ${phoneShort ? styles.phoneHide : ''}`}>{prefix}</span>}
        {label ? (
          <span className={styles.current}>{label}</span>
        ) : phoneShort && currentOpt?.shortLabel ? (
          <span className={styles.current}>
            <span className={styles.phoneHide}>{currentOpt.label}</span>
            <span className={styles.phoneOnly}>{currentOpt.shortLabel}</span>
          </span>
        ) : (
          <span className={styles.current}>{currentOpt?.label ?? value}</span>
        )}
        <ChevronDown
          size={compact ? 13 : 15}
          className={`${styles.chevron} ${open ? styles.chevronOpen : ''}`}
          aria-hidden="true"
        />
      </button>

      {menuEl && (typeof document !== 'undefined' ? createPortal(menuEl, document.body) : menuEl)}
    </div>
  );
}
