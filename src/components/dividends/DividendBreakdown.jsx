import { OTHER_SLICE_COLOR, sliceColor } from '@/components/charts/RingSlices';
import styles from './DividendBreakdown.module.css';

// One colour per payer; more than this would be hard to tell apart.
const MAX_PAYERS = 8;

/** The biggest payers, with everything else added up as "Other". */
function groupTopPayers(symbols, max) {
  const sorted = symbols.filter((s) => s.total > 0).sort((a, b) => b.total - a.total);
  const top = sorted
    .slice(0, max)
    .map((s, index) => ({ label: s.symbol, total: s.total, color: sliceColor(index) }));
  const rest = sorted.slice(max);
  if (rest.length === 0) return top;
  return [
    ...top,
    {
      label: 'Other',
      total: rest.reduce((sum, s) => sum + s.total, 0),
      color: OTHER_SLICE_COLOR,
    },
  ];
}

/** Segmented bar and legend showing which holdings paid the dividends. */
export function DividendBreakdown({ symbols = [], max = MAX_PAYERS, formatAmount }) {
  const items = groupTopPayers(symbols, Math.min(max, MAX_PAYERS));
  if (items.length === 0) return null;
  return (
    <div>
      <div className={styles.dividendsBar} aria-hidden="true">
        {items.map((item) => (
          <span key={item.label} style={{ flexGrow: item.total, backgroundColor: item.color }} />
        ))}
      </div>
      <ul className={`${styles.legend} ${items.length > 6 ? styles.legendWide : ''}`}>
        {items.map((item) => (
          <li key={item.label}>
            <span
              className={styles.swatch}
              style={{ backgroundColor: item.color }}
              aria-hidden="true"
            />
            <span className={styles.symbol}>{item.label}</span>
            <span className={`${styles.amount} tabular-nums`}>{formatAmount(item.total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
