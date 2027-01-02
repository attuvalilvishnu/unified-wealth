import { formatCurrency, inView } from '@/utils/format';
import styles from './WeekRange.module.css';

/**
 * Where the price sits between the year's low and high: the low, a track with a dot, the high.
 * Empty (still taking its place, so the rows line up) when the low and high are not known.
 * `currency` is the price's own; the ends follow the CAD / USD choice. Without `caption`, a
 * column heading above names it.
 */
export function WeekRange({
  low,
  high,
  price,
  currency,
  displayCurrency,
  usdToCad,
  caption = true,
  className = '',
}) {
  const classes = `${styles.range} ${className}`;
  if (!(low > 0 && high > low && price > 0)) return <div className={classes} aria-hidden="true" />;
  const at = Math.min(100, Math.max(0, ((price - low) / (high - low)) * 100));
  const shown = (amount) => {
    const v = inView(amount, currency, displayCurrency, usdToCad);
    return formatCurrency(v.amount, v.currency);
  };
  return (
    <div
      className={`${classes} tabular-nums`}
      role="img"
      aria-label={`52-week range ${shown(low)} to ${shown(high)}: the price is ${Math.round(at)}% of the way up`}
    >
      <span data-part="end">{shown(low)}</span>
      <span className={styles.track}>
        <span className={styles.dot} style={{ left: `${at}%` }} />
      </span>
      <span data-part="end">{shown(high)}</span>
      {caption && <span className={styles.caption}>52-week range</span>}
    </div>
  );
}
