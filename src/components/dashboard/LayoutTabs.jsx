'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import pill from '@/components/common/PillSwitch.module.css';
import { LayoutPicker } from './LayoutPicker';
import styles from './LayoutTabs.module.css';

/**
 * The layouts as tabs, [[id, name]]. Those that do not fit the width go under More; the one
 * shown always stays a tab.
 */
export function LayoutTabs({ options, value, onChange }) {
  const wrapRef = useRef(null);
  const measureRef = useRef(null);
  const [fit, setFit] = useState(options.length);
  const names = options.map(([, name]) => name).join('\n');

  useLayoutEffect(() => {
    const measure = () => {
      const room = wrapRef.current?.clientWidth || 0;
      const row = measureRef.current;
      if (!row || room === 0) return;
      const widths = [...row.children].map((child) => child.offsetWidth);
      const moreWidth = widths.pop();
      // The frame of the row and the gaps between tabs.
      const frame = row.offsetWidth - widths.reduce((sum, w) => sum + w, 0) - moreWidth;
      if (row.offsetWidth - moreWidth <= room) {
        setFit(widths.length);
        return;
      }
      let used = frame + moreWidth;
      let count = 0;
      while (count < widths.length && used + widths[count] <= room) {
        used += widths[count];
        count += 1;
      }
      setFit(Math.max(1, count));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(wrapRef.current);
    return () => observer.disconnect();
  }, [names]);

  let shown = options.slice(0, fit);
  const picked = options.find(([id]) => id === value);
  if (picked && !shown.includes(picked)) shown = [...shown.slice(0, Math.max(0, fit - 1)), picked];
  const rest = options.filter((option) => !shown.includes(option));

  return (
    <div ref={wrapRef} className={styles.wrap}>
      <div className={pill.switch} role="group" aria-label="Dashboard layout">
        {shown.map(([id, name]) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === value}
            className={`${pill.option} ${id === value ? pill.active : ''} ${styles.tab}`}
            onClick={() => id !== value && onChange(id)}
          >
            {name}
          </button>
        ))}
        {rest.length > 0 && (
          <LayoutPicker
            more
            className={pill.option}
            layouts={rest.map(([id, name]) => ({ id, name }))}
            value={value}
            onChange={onChange}
          />
        )}
      </div>
      {/* Every tab, out of sight, to know how many fit. */}
      <div ref={measureRef} className={`${pill.switch} ${styles.measure}`} aria-hidden="true">
        {options.map(([id, name]) => (
          <span key={id} className={`${pill.option} ${styles.tab}`}>
            {name}
          </span>
        ))}
        <span className={pill.option}>More ⌄</span>
      </div>
    </div>
  );
}
