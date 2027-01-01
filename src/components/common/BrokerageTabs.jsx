'use client';

import { useRef } from 'react';
import { useSwipeTabs } from '@/lib/hooks/useSwipeTabs';
import styles from './BrokerageTabs.module.css';
import { useBrokerageLabel } from '@/components/layout/PreferencesContext';

/**
 * All / Wealthsimple / Questrade at the top of a page. Hidden when there is nothing to choose.
 * `end` sits at the right end of the same row (say, an account picker), outside the tabs' scroll
 * so its menu is not cut off.
 */
export function BrokerageTabs({ brokerages, value, onChange, end = null }) {
  const brokerageLabel = useBrokerageLabel();
  // A swipe across the page moves between brokerages before a page's own tabs.
  const ref = useRef(null);
  useSwipeTabs(ref, 2);
  const names = value === 'ALL' || brokerages.includes(value) ? brokerages : [...brokerages, value];
  const noTabs = names.length < 2 && value === 'ALL';
  if (noTabs && !end) return null;

  const tabs = noTabs ? null : (
    <div ref={ref} className={styles.tabs} role="tablist" aria-label="Brokerage">
      {['ALL', ...names].map((name) => (
        <button
          key={name}
          type="button"
          role="tab"
          aria-selected={value === name}
          className={`${styles.tab} ${value === name ? styles.active : ''}`}
          onClick={() => onChange(name)}
        >
          {name === 'ALL' ? 'All' : brokerageLabel(name)}
        </button>
      ))}
    </div>
  );
  if (!end) return tabs;
  return (
    <div className={styles.withEnd}>
      {tabs}
      <div className={styles.end}>{end}</div>
    </div>
  );
}
