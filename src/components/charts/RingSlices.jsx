import { useId } from 'react';
import styles from './RingSlices.module.css';

const SLICE_COLORS = 8;
export const OTHER_SLICE_COLOR = 'var(--slice-other)';

/** Colours are never reused: anything after the eighth slice is grey. */
export function sliceColor(index) {
  return index < SLICE_COLORS ? `var(--slice-${index + 1})` : OTHER_SLICE_COLOR;
}

/**
 * Highlights while a mouse points at something. Not for touch: Safari spends the first tap on
 * the highlight when there is one, so a button would need a second tap.
 */
export function hoverProps(onChange, index) {
  return {
    onPointerEnter: (event) => {
      if (event.pointerType !== 'touch') onChange?.(index);
    },
    onPointerLeave: (event) => {
      if (event.pointerType !== 'touch') onChange?.(null);
    },
  };
}

/**
 * The ring used by every allocation chart, drawn inside an <svg> and starting at the top.
 * Each slice needs `label`, `index`, `color` and `share` (0 to 1).
 */
export function RingSlices({ slices, cx, cy, radius, activeIndex = null, onActiveChange, onSelect }) {
  const sheenId = useId();
  const circumference = 2 * Math.PI * radius;
  const thickness = radius * 0.28;
  const gap = slices.filter((slice) => slice.share > 0).length > 1 ? radius * 0.04 : 0;
  const outer = radius + thickness / 2;
  const at = (fraction) => (radius + (fraction - 0.5) * thickness) / outer;

  const arcs = slices.reduce((acc, slice) => {
    const start = acc.length > 0 ? acc[acc.length - 1].end : 0;
    const length = slice.share * circumference;
    // Small slices keep their size; a gap would hide them.
    const inset = length > gap * 2 ? gap : 0;
    acc.push({ ...slice, length: length - inset, offset: -(start + inset / 2), end: start + length });
    return acc;
  }, []);

  return (
    <g transform={`rotate(-90 ${cx} ${cy})`}>
      <defs>
        {/* Light on the inside, shade at the edges: depth without changing slice sizes. */}
        <radialGradient id={sheenId} gradientUnits="userSpaceOnUse" cx={cx} cy={cy} r={outer}>
          <stop offset={at(0)} stopColor="#000" stopOpacity="0.28" />
          <stop offset={at(0.3)} stopColor="#fff" stopOpacity="0.3" />
          <stop offset={at(0.6)} stopColor="#fff" stopOpacity="0.04" />
          <stop offset={1} stopColor="#000" stopOpacity="0.3" />
        </radialGradient>
      </defs>
      <circle
        cx={cx}
        cy={cy}
        r={radius}
        fill="none"
        stroke="var(--bg-surface-subtle)"
        strokeWidth={thickness}
      />
      {/* A blurred copy below gives the glow, and the sheen on top gives depth. */}
      {['glow', 'slices', 'sheen'].map((layer) => (
        <g
          key={layer}
          className={styles[layer]}
          style={layer === 'glow' ? { filter: `blur(${radius * 0.11}px)` } : undefined}
        >
          {arcs.map((arc) => (
            <circle
              key={`${arc.label}-${arc.index}`}
              cx={cx}
              cy={cy}
              r={radius}
              fill="none"
              stroke={layer === 'sheen' ? `url(#${sheenId})` : arc.color}
              strokeWidth={activeIndex === arc.index ? thickness * 1.28 : thickness}
              strokeDasharray={`${arc.length} ${circumference}`}
              strokeDashoffset={arc.offset}
              opacity={activeIndex === null || activeIndex === arc.index ? 1 : 0.35}
              {...hoverProps(onActiveChange, arc.index)}
              onClick={() => (onSelect ? onSelect(arc) : onActiveChange?.(arc.index))}
            />
          ))}
        </g>
      ))}
    </g>
  );
}
