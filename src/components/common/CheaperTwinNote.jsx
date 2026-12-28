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
        <strong>Cheaper twin: {name}</strong>{' '}
        {twin.close ? `is a near twin (${twin.group})` : `follows the same ${twin.group}`} for{' '}
        {pct(twin.merPct)} a year, not {pct(twin.ownMerPct)} for {twinName(symbol)}.{saves}
        {held && ' Selling to switch can mean tax on the gain outside a TFSA, RRSP or FHSA.'}
      </span>
      {action}
    </p>
  );
}
