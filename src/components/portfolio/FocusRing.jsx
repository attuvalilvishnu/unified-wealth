'use client';

import { useState } from 'react';
import { OTHER_SLICE_COLOR, RingSlices, sliceColor } from '@/components/charts/RingSlices';
import styles from './FocusRing.module.css';

const FIXED_COLORS = { cash: 'var(--slice-cash)', other: OTHER_SLICE_COLOR };

/** The portfolio by what it invests in, with the investments of each group listed. */
export function FocusRing({ groups, formatAmount }) {
  const [activeIndex, setActiveIndex] = useState(null);
  const slices = groups.map((group, index) => ({
    ...group,
    index,
    color: FIXED_COLORS[group.key] || sliceColor(group.colorIndex),
  }));
  const active = activeIndex === null ? null : slices[activeIndex];
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);

  return (
    <div className={styles.layout}>
      <div className={styles.ring}>
        <svg
          viewBox="0 0 200 200"
          className={styles.svg}
          role="img"
          aria-label="Portfolio by focus donut chart"
        >
          <RingSlices
            slices={slices}
            cx={100}
            cy={100}
            radius={84}
            activeIndex={activeIndex}
            onActiveChange={setActiveIndex}
          />
        </svg>
        <div className={styles.center}>
          <span className={`${styles.total} tabular-nums`}>
            {formatAmount(active ? active.value : total)}
          </span>
          <span className={styles.caption}>{active ? active.label : 'Portfolio Value'}</span>
        </div>
      </div>

      <ul className={styles.legend}>
        {slices.map((slice) => (
          <li
            key={slice.key}
            className={activeIndex === slice.index ? styles.active : undefined}
            onMouseEnter={() => setActiveIndex(slice.index)}
            onMouseLeave={() => setActiveIndex(null)}
          >
            <span
              className={styles.swatch}
              style={{ backgroundColor: slice.color }}
              aria-hidden="true"
            />
            <span className={styles.text}>
              <span className={styles.label}>{slice.label}</span>
              <span className={styles.symbols}>{slice.symbols.join(', ')}</span>
            </span>
            <span className={`${styles.numbers} tabular-nums`}>
              <span className={styles.label}>{(slice.share * 100).toFixed(1)}%</span>
              <span className={styles.symbols}>{formatAmount(slice.value)}</span>
            </span>
          </li>
        ))}
      </ul>
      {groups.some((group) => group.key === 'world') && (
        <p className={styles.note}>World funds also hold many US companies.</p>
      )}
    </div>
  );
}
