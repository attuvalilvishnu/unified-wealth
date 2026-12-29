import Link from 'next/link';
import { PiggyBank } from 'lucide-react';
import { twinName } from '@/lib/market/fundTwins';
import { formatCurrency } from '@/utils/format';
import styles from './CheaperTwinNote.module.css';

const pct = (value) => `${Number(value).toFixed(2)}%`;

/**
 * A fund that does the same job for less: "VOO follows the same S&P 500 for 0.03% a year, not
 * 0.09%", with the fee saved a year on what is held, a word on selling to switch when it is held,
 * and an optional button (`action`) such as "Use VOO in this mix".
 */
export function CheaperTwinNote({ twin, symbol, held = false, currency = 'CAD', action = null }) {
  if (!twin) return null;
  const name = twinName(twin.symbol);
  const saves =
    twin.savesPerYear !== null && twin.savesPerYear >= 1
      ? ` About ${formatCurrency(twin.savesPerYear, currency, { decimals: 0 })} a year less on what you hold.`
      : '';
  return (
    <p className={styles.note}>
      <PiggyBank size={14} aria-hidden="true" className={styles.icon} />
      <span>
        <strong>
          Cheaper twin:{' '}
          <Link
            href={`/positions/${encodeURIComponent(twin.symbol)}`}
            className={styles.twinLink}
            title={`Open ${name}`}
          >
            {name}
          </Link>
        </strong>{' '}
        {twin.close ? `is a near twin (${twin.group})` : `follows the same ${twin.group}`} for{' '}
        {pct(twin.merPct)} a year, not {pct(twin.ownMerPct)} for {twinName(symbol)}.{saves}
        {held && ' Selling to switch can mean tax on the gain outside a TFSA, RRSP or FHSA.'}
      </span>
      {action}
    </p>
  );
}

/** Said of a fund that already has the lowest fee of its twins (cheapestOfTwins). */
export function CheapestTwinNote({ cheapest, symbol }) {
  if (!cheapest) return null;
  const symbols = cheapest.twinSymbols || cheapest.twins;
  const links = cheapest.twins.map((name, i) => (
    <Link
      key={name}
      href={`/positions/${encodeURIComponent(symbols[i] || name)}`}
      className={styles.twinLink}
      title={`Open ${name}`}
    >
      {name}
    </Link>
  ));
  const others = links.flatMap((link, i) => [
    i === 0 ? null : i === links.length - 1 ? ' and ' : ', ',
    link,
  ]);
  return (
    <p className={styles.note}>
      <PiggyBank size={14} aria-hidden="true" className={styles.icon} />
      <span>
        <strong>Lowest fee of its twins:</strong> {twinName(symbol)} at {pct(cheapest.merPct)} a
        year costs no more than {others}, which{' '}
        {cheapest.close ? 'have near the same mix' : `follow the same ${cheapest.group}`}.
      </span>
    </p>
  );
}
