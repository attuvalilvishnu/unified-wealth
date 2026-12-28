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
    // The unit price is rounded on the statement: the one its value gives, so they agree
    price: f.value > 0 ? f.value / f.units : f.price,
  }));
}

/** "2026-09-30" from a holding named "… (statement of Sep 30, 2026)" (null when it is not). */
export function statementDateOfName(name) {
  const m = String(name || '').match(/\(statement of ([A-Z][a-z]{2}) (\d{1,2}), (\d{4})\)\s*$/);
  const month = m ? MONTH_NAMES.indexOf(m[1]) + 1 : 0;
  return month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
}

/**
 * What each plan's account holds now, from its holdings: { rrsp: { asOf, value }, ... }. `asOf` is
 * the date of the statement it was last updated from (null when it was typed in).
 */
export function savedPlanStatements(rows = []) {
  const saved = {};
  for (const account of PLAN_ACCOUNTS) {
    const own = rows.filter(
      (row) =>
        row.ticker === account.ticker || String(row.ticker || '').startsWith(`${account.ticker}-`),
    );
    if (own.length === 0) continue;
    const dates = own.map((row) => statementDateOfName(row.security_name));
    saved[account.key] = {
      asOf: dates.every((d) => d && d === dates[0]) ? dates[0] : null,
      value:
        Math.round(
          own.reduce(
            (sum, row) => sum + Number(row.quantity || 0) * Number(row.current_price || 0),
            0,
          ) * 100,
        ) / 100,
    };
  }
  return saved;
}

/**
 * A holding of a group plan's account, as its statement names it: the fund's name, and the date
 * of the statement it is from. Null for any other holding.
 */
export function planFundOf(holding) {
  const ticker = String(holding?.ticker || '');
  if (!PLAN_ACCOUNTS.some((a) => ticker === a.ticker || ticker.startsWith(`${a.ticker}-`))) {
    return null;
  }
  const name = String(holding.securityName || ticker)
    .replace(/\s*\(statement of [^)]*\)\s*$/, '')
    .trim();
  return { name, asOf: statementDateOfName(holding.securityName) };
}

/**
 * The quarterly statements still to come after the latest one (`asOf`), up to the end of the last
 * year money went in: each by its last day ("2026-12-31"). A statement covers a quarter and comes
 * out after it ends.
 */
export function expectedStatements(asOf, lastYear) {
  const m = String(asOf || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return [];
  const until = Math.max(Number(m[1]), Number(lastYear) || 0);
  const ends = [];
  for (let year = Number(m[1]); year <= until; year += 1) {
    for (const end of ['03-31', '06-30', '09-30', '12-31']) {
      const day = `${year}-${end}`;
      if (day > asOf) ends.push(day);
    }
  }
  return ends;
}
