'use client';

import { useSyncExternalStore } from 'react';
import { ChevronsLeft } from 'lucide-react';
import styles from './SideRail.module.css';

// Whether the side menu is open on a laptop, kept on this device and shared by every page that
// has one; open until closed. (The key is the one Plan's menu first used, so a choice made there
// carries on.)
const RAIL_KEY = 'plan-rail';
const railListeners = new Set();
let railChosen = null; // this visit's choice, for when the device can't keep it
function subscribeRail(listener) {
  railListeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    railListeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}
function readRailOpen() {
  if (railChosen !== null) return railChosen;
  try {
    return window.localStorage.getItem(RAIL_KEY) !== 'closed';
  } catch {
    return true;
  }
}
function saveRailOpen(open) {
  railChosen = open;
  try {
    window.localStorage.setItem(RAIL_KEY, open ? 'open' : 'closed');
  } catch {
    // Private mode: railChosen keeps it for this visit
  }
  railListeners.forEach((listener) => listener());
}

/**
 * The app's one side menu: a slim rail on the left of the page on a laptop, narrowed to icons
 * by its button; narrower screens don't show it (their pages keep their own tabs).
 *
 * groups: [{ heading?, items: [{ id, label, href, icon?, short?, count?, active, onSelect }] }].
 * An item shows its icon, or when it has none its `short` text, in the narrowed rail; `count`
 * sits small at its right end while the rail is open.
 */
export function SideRailLayout({ label, groups, children }) {
  const open = useSyncExternalStore(subscribeRail, readRailOpen, () => true);
  // One place only (say, Accounts without a contribution history): nothing to choose, no menu
  const itemCount = groups.reduce((n, group) => n + group.items.length, 0);
  if (itemCount < 2) return children;

  return (
    <div className={`${styles.layout} ${open ? '' : styles.closed}`}>
      <nav className={styles.rail} aria-label={label}>
        <div className={styles.head}>
          <button
            type="button"
            className={styles.toggle}
            onClick={() => saveRailOpen(!open)}
            aria-expanded={open}
            aria-label={open ? 'Narrow the side menu' : 'Widen the side menu'}
            title={open ? 'Narrow the side menu' : 'Widen the side menu'}
          >
            <ChevronsLeft size={16} aria-hidden="true" className={styles.chevron} />
          </button>
        </div>
        {groups.map((group, groupIndex) => (
          <div key={group.heading || groupIndex} className={styles.group}>
            {group.heading && (
              <div className={styles.heading} aria-hidden={!open || undefined}>
                <span className={styles.label}>{group.heading}</span>
              </div>
            )}
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <a
                  key={item.id}
                  href={item.href}
                  aria-current={item.active ? 'page' : undefined}
                  aria-label={
                    open ? undefined : [group.heading, item.label].filter(Boolean).join(' ')
                  }
                  title={open ? undefined : [group.heading, item.label].filter(Boolean).join(' ')}
                  className={`${styles.item} ${item.active ? styles.itemActive : ''}`}
                  onClick={(e) => {
                    e.preventDefault();
                    if (!item.active) item.onSelect();
                  }}
                >
                  {Icon ? (
                    <Icon size={16} aria-hidden="true" />
                  ) : (
                    <span className={styles.short} aria-hidden="true">
                      {item.short}
                    </span>
                  )}
                  <span className={`${styles.label} ${Icon ? styles.labelAfterIcon : ''}`}>
                    {item.label}
                  </span>
                  {item.count !== undefined && item.count !== null && (
                    <span className={`${styles.count} tabular-nums`}>{item.count}</span>
                  )}
                </a>
              );
            })}
          </div>
        ))}
      </nav>
      <div className={styles.content}>{children}</div>
    </div>
  );
}
