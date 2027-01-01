import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { dividendsHref, EXPECTED_PERIOD } from '@/lib/portfolio/dividends';
import styles from './DividendsHeading.module.css';

/**
 * "Dividends earned" with its period on the right: all time, one year or next year's estimate.
 * When `linked`, the whole card around it (which needs `position: relative`) opens the
 * Dividends page on the same period. The Dividends page has its own Earned / Forecast switch, so
 * there the list has no expected year (`withExpected` false) and the forecast has no list.
 */
export function DividendsHeading({
  analytics,
  period,
  onChange,
  linked = false,
  withExpected = true,
  // With `linked`: only the title opens the page, so the card around it can do something else
  titleOnly = false,
}) {
  const title = period === EXPECTED_PERIOD ? 'Dividends expected' : 'Dividends earned';
  // The chosen year stays listed after switching to a brokerage that paid nothing that year.
  const isYear = period !== 'ALL' && period !== EXPECTED_PERIOD;
  const years = new Set([...analytics.availableYears, ...(isYear ? [Number(period)] : [])]);
  const options = [
    { value: 'ALL', label: 'All time' },
    ...(withExpected ? [{ value: EXPECTED_PERIOD, label: `${analytics.nextYear} expected` }] : []),
    ...[...years]
      .sort((a, b) => b - a)
      .map((year) => ({ value: String(year), label: String(year) })),
  ];
  return (
    <div className={styles.heading}>
      {linked ? (
        <Link
          href={dividendsHref(period)}
          className={`${styles.link} ${titleOnly ? styles.titleOnly : ''}`}
        >
          {title}
          <ChevronRight size={16} className={styles.chevron} aria-hidden="true" />
        </Link>
      ) : (
        <span>{title}</span>
      )}
      {(withExpected || period !== EXPECTED_PERIOD) && (
        <span className={styles.period}>
          <FilterPillDropdown
            ariaLabel="Dividend period"
            compact
            align="right"
            value={period}
            options={options}
            onChange={onChange}
          />
        </span>
      )}
    </div>
  );
}
