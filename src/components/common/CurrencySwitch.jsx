import { PillSwitch } from './PillSwitch';

const CURRENCIES = [
  ['CAD', 'CAD'],
  ['USD', 'USD'],
];

/** CAD / USD switch for the amounts on a page. */
export function CurrencySwitch({ value, onChange }) {
  return <PillSwitch label="Display currency" value={value} options={CURRENCIES} onChange={onChange} />;
}
