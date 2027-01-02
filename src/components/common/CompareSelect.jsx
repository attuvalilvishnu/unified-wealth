'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, GitCompareArrows } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { ComparePreview, preloadInstruments } from '@/components/common/ComparePreview';
import { canCompare, MAX_COMPARE } from '@/lib/market/compareLink';
import styles from './CompareSelect.module.css';

/**
 * Picking securities on a list to compare: `selecting` turns the rows into tick boxes, and
 * up to five can be picked (only ones with a market price).
 */
export function useCompareSelect() {
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState([]);
  const isPicked = (ticker) => picked.includes(String(ticker || '').toUpperCase());
  const toggle = (ticker) => {
    const t = String(ticker || '').toUpperCase();
    if (!canCompare(t)) return;
    setPicked((list) =>
      list.includes(t)
        ? list.filter((x) => x !== t)
        : list.length >= MAX_COMPARE
          ? list
          : [...list, t],
    );
  };
  return {
    selecting,
    picked,
    isPicked,
    toggle,
    full: picked.length >= MAX_COMPARE,
    start: () => setSelecting(true),
    stop: () => {
      setSelecting(false);
      setPicked([]);
    },
  };
}

/** "Compare" at the top of a list: starts picking, and stops it again. */
export function CompareButton({ select }) {
  return (
    <Button
      size="sm"
      pill
      aria-pressed={select.selecting}
      onClick={select.selecting ? select.stop : select.start}
    >
      <GitCompareArrows size={14} aria-hidden="true" />
      {select.selecting ? 'Cancel' : 'Compare'}
    </Button>
  );
}

/** The tick at the start of a row while picking; a holding with no market price gets none. */
export function PickMark({ select, ticker }) {
  if (!select.selecting) return null;
  if (!canCompare(ticker)) return <span className={styles.markEmpty} aria-hidden="true" />;
  const on = select.isPicked(ticker);
  return (
    <span className={`${styles.mark} ${on ? styles.markOn : ''}`} aria-hidden="true">
      {on && <Check size={13} strokeWidth={3} />}
    </span>
  );
}

/**
 * While picking, a row's click picks it instead of opening its page. Spread onto the row's
 * link or button: `{...pickProps(select, ticker)}`.
 */
export function pickProps(select, ticker) {
  if (!select.selecting) return {};
  const allowed = canCompare(ticker);
  return {
    onClick: (event) => {
      event.preventDefault();
      event.stopPropagation();
      select.toggle(ticker);
    },
    role: 'checkbox',
    'aria-checked': select.isPicked(ticker),
    'aria-disabled': !allowed || (select.full && !select.isPicked(ticker)) || undefined,
  };
}

/**
 * The bar at the bottom of the screen while picking: how many, and Compare. `period` is the one
 * the summary opens on.
 */
export function CompareBar({ select, period }) {
  const [open, setOpen] = useState(false);
  // Each is loaded as soon as it is picked, so the summary has them when Compare is pressed
  const pickedKey = select.picked.join(',');
  useEffect(() => {
    if (pickedKey) preloadInstruments(pickedKey.split(','));
  }, [pickedKey]);
  if (!select.selecting) return null;
  const n = select.picked.length;
  // On the page itself: the page's entrance animation leaves a transform, which would hold a
  // fixed bar at the foot of a long list instead of the foot of the screen.
  return createPortal(
    <div className={styles.bar} role="region" aria-label="Compare">
      <span className={styles.barText}>
        {n === 0
          ? `Pick 2 to ${MAX_COMPARE} to compare`
          : n === 1
            ? 'Pick one more'
            : `${n} picked${select.full ? ` (${MAX_COMPARE} at most)` : ''}`}
      </span>
      <div className={styles.barActions}>
        <Button size="sm" pill onClick={select.stop}>
          Cancel
        </Button>
        {n >= 2 ? (
          <button type="button" className={styles.go} onClick={() => setOpen(true)}>
            Compare ({n})
          </button>
        ) : (
          <span className={`${styles.go} ${styles.goOff}`} aria-disabled="true">
            Compare
          </span>
        )}
      </div>
      <ComparePreview
        open={open && n >= 2}
        symbols={select.picked}
        initialPeriod={period}
        onClose={() => setOpen(false)}
        onRemove={select.toggle}
      />
    </div>,
    document.body,
  );
}
