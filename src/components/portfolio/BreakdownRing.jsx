'use client';

import { useState } from 'react';
import Link from 'next/link';
import { hoverProps, OTHER_SLICE_COLOR, RingSlices } from '@/components/charts/RingSlices';
import { placeRingLabels } from '@/components/charts/ringLabels';
import styles from './BreakdownRing.module.css';

const WIDTH = 336;
const HEIGHT = 240;
const RADIUS = 78;
const LABEL_COLUMN = 102;

const formatShare = (pct) => (pct > 0 && pct < 0.05 ? '<0.1%' : `${pct.toFixed(1)}%`);

// More slices than this are too many to name around the ring: the biggest are named, and the
// rest share one label and one colour.
const MAX_NAMED = 8;
const NAMED_WHEN_MANY = 6;

function labelParts(slices, smaller) {
  const parts = slices
    .slice(0, slices.length - smaller.length)
    .map((slice) => ({ ...slice, label: slice.shortLabel || slice.label, members: [slice.index] }));
  if (smaller.length === 0) return parts;
  return [
    ...parts,
    {
      key: 'smaller',
      label: `${smaller.length} smaller`,
      share: smaller.reduce((sum, slice) => sum + slice.share, 0),
      pct: smaller.reduce((sum, slice) => sum + slice.pct, 0),
      color: OTHER_SLICE_COLOR,
      members: smaller.map((slice) => slice.index),
    },
  ];
}

/**
 * A ring with its slices named beside it and all of them listed below, biggest first. Slices need `key`, `label`, `value`, `share` (of the
 * ring), `pct` (shown) and `color`; `shortLabel`, `detail` and `href` are optional.
 */
export function BreakdownRing({ slices, title, ariaLabel, note, formatAmount }) {
  const [activeIndex, setActiveIndex] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const namedCount = slices.length > MAX_NAMED ? NAMED_WHEN_MANY : slices.length;
  const indexed = slices.map((slice, index) => ({
    ...slice,
    index,
    color: index < namedCount ? slice.color : OTHER_SLICE_COLOR,
  }));
  const smaller = indexed.slice(namedCount);
  const active = indexed[activeIndex] || null;
  const parts = labelParts(indexed, smaller);
  const labels = placeRingLabels({
    slices: parts,
    cx: WIDTH / 2,
    cy: HEIGHT / 2,
    radius: RADIUS * 1.16,
    columnOffset: LABEL_COLUMN,
    lineHeight: 28,
    height: HEIGHT,
  });
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);

  return (
    <div className={styles.layout}>
      <div className={styles.ring}>
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className={styles.svg}
          role="img"
          aria-label={ariaLabel}
        >
          <RingSlices
            slices={indexed}
            cx={WIDTH / 2}
            cy={HEIGHT / 2}
            radius={RADIUS}
            activeIndex={active ? activeIndex : null}
            onActiveChange={setActiveIndex}
          />
          {labels.map((label) => {
            const part = parts[label.index];
            return (
              <g
                key={part.key}
                className={styles.sliceLabel}
                opacity={!active || part.members.includes(active.index) ? 1 : 0.35}
                {...hoverProps(setActiveIndex, part.members.length === 1 ? part.members[0] : null)}
              >
                <polyline
                  points={`${label.x1},${label.y1} ${label.x - label.side * 6},${label.y} ${label.x - label.side * 2},${label.y}`}
                  fill="none"
                  stroke={part.color}
                />
                <text y={label.y - 2} textAnchor={label.side > 0 ? 'start' : 'end'}>
                  <tspan x={label.x}>{part.label}</tspan>
                  <tspan x={label.x} dy="13" className={styles.slicePct}>
                    {formatShare(part.pct)}
                  </tspan>
                </text>
              </g>
            );
          })}
        </svg>
        <div className={styles.center}>
          <span className={`${styles.total} tabular-nums`}>
            {formatAmount(active ? active.value : total)}
          </span>
          <span className={styles.caption}>{active ? active.label : title}</span>
        </div>
      </div>

      <ul className={styles.legend}>
        {(showAll ? indexed : indexed.slice(0, namedCount)).map((slice) => {
          const content = (
            <>
              <span
                className={styles.swatch}
                style={{ backgroundColor: slice.color }}
                aria-hidden="true"
              />
              <span className={styles.text}>
                <span className={styles.label}>{slice.label}</span>
                {slice.detail && <span className={styles.detail}>{slice.detail}</span>}
              </span>
              <span className={`${styles.numbers} tabular-nums`}>
                <span className={styles.label}>{formatShare(slice.pct)}</span>
                <span className={styles.detail}>{formatAmount(slice.value)}</span>
              </span>
            </>
          );
          return (
            <li
              key={slice.key}
              className={activeIndex === slice.index ? styles.active : undefined}
              {...hoverProps(setActiveIndex, slice.index)}
            >
              {slice.href ? (
                <Link href={slice.href} className={styles.row}>
                  {content}
                </Link>
              ) : (
                <div className={styles.row}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
      {smaller.length > 0 && (
        <button
          type="button"
          className={styles.showAll}
          aria-expanded={showAll}
          onClick={() => setShowAll((open) => !open)}
        >
          {showAll ? 'Show fewer' : `Show ${smaller.length} smaller`}
        </button>
      )}
      {note && <p className={styles.note}>{note}</p>}
    </div>
  );
}
