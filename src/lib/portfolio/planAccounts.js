/**
 * A group plan's accounts (an employer's, such as Manulife's), each kept as holdings added by
 * hand: it shows on every page and counts in the portfolio. `ticker` starts the symbol of each
 * of its holdings, which tells the account apart whatever it is named.
 */
export const PLAN_ACCOUNTS = [
  {
    key: 'rrsp',
    label: 'My RRSP',
    accountName: 'Group RRSP',
    accountType: 'RRSP',
    ticker: 'GROUP-RRSP',
  },
  {
    key: 'spousal',
    label: 'Spousal RRSP',
    accountName: 'Spousal RRSP',
    accountType: 'RRSP',
    ticker: 'GROUP-SRRSP',
  },
  {
    key: 'rpp',
    label: 'Pension (RPP)',
    accountName: 'Pension (RPP)',
    accountType: 'RPP',
    ticker: 'GROUP-RPP',
  },
];

export const planAccount = (key) => PLAN_ACCOUNTS.find((account) => account.key === key) || null;

const MONTH_NAMES = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
/** "Sep 30, 2026" from "2026-09-30" (null when there is no date). */
export function statementDate(asOf) {
  const m = String(asOf || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${MONTH_NAMES[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : null;
}

/**
 * The holdings a statement's funds make: one a fund, or one of the whole value. With the
 * statement's date in their names, so the value is seen for the day it was.
 */
export function planStatementHoldings(account, { funds = [], value, asOf = null }) {
  const day = statementDate(asOf);
  const dated = (name) => (day ? `${name} (statement of ${day})` : name).slice(0, 160);
  const usable = funds.filter((f) => f.units > 0 && f.price > 0);
  if (usable.length === 0) {
    return [
      {
        ticker: account.ticker,
        securityName: dated(`${account.accountName} balance`),
        quantity: 1,
        price: value,
      },
    ];
  }
  return usable.map((f) => ({
    ticker: `${account.ticker}-${f.code}`.slice(0, 24),
    securityName: dated(f.name),
    quantity: f.units,
    price: f.price,
  }));
}
