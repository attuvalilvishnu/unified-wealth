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
    // A value from the plan's app after the statement: later than it, so an older statement does
    // not replace it
    const appAsOf = own
      .map((row) => {
        try {
          return JSON.parse(row.notes || '{}').appValue?.asOf || null;
        } catch {
          return null;
        }
      })
      .find(Boolean);
    // Whether its growth in value was kept (statements read before that are read again)
    const logged = own.some((row) => {
      try {
        return (JSON.parse(row.notes || '{}').growthLog || []).some((g) => g.asOf === dates[0]);
      } catch {
        return false;
      }
    });
    saved[account.key] = {
      asOf:
        appAsOf && appAsOf > (dates[0] || '')
          ? appAsOf
          : dates.every((d) => d && d === dates[0])
            ? dates[0]
            : null,
      documented: logged,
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

/** A fund's mix by asset class, as one line: "US Large Cap Eqty 44.5% · Int'l Equity 28.5% · …". */
export function assetMixText(mix = []) {
  return [...(mix || [])]
    .sort((a, b) => b.pct - a.pct)
    .map((part) => `${part.name} ${part.pct}%`)
    .join(' · ');
}

/**
 * What a group plan's account gained, as its statements show it: the growth in value of each
 * statement uploaded (once each), the statements missing from the first contribution to the
 * latest one (so the gain is not complete without them), and the plan's own rate of return.
 */
export function documentedGain(holdings = []) {
  const log = new Map();
  let returns = null;
  for (const h of holdings) {
    for (const item of h.growthLog || []) log.set(item.asOf, item);
    if (h.planReturns) returns = h.planReturns;
  }
  const statements = [...log.values()].sort((a, b) => String(a.asOf).localeCompare(String(b.asOf)));
  if (statements.length === 0) return null;
  const gain = statements.reduce((sum, item) => sum + Number(item.growth || 0), 0);
  const latest = statements.at(-1).asOf;
  const first = returns?.firstContribution || null;
  // Every quarter from the one of the first contribution to the latest statement
  const missing = [];
  if (first) {
    const startYear = Number(first.slice(0, 4));
    for (let year = startYear; year <= Number(latest.slice(0, 4)); year += 1) {
      for (const end of ['03-31', '06-30', '09-30', '12-31']) {
        const day = `${year}-${end}`;
        if (day >= first && day <= latest && !log.has(day)) missing.push(day);
      }
    }
  }
  // The gain since the first contribution: the growth of every statement when none is missing,
  // else estimated from the plan's own rate of return since then (approximate)
  const valueNow = holdings.reduce(
    (sum, h) => sum + Number(h.quantity || 0) * Number(h.currentPrice ?? h.price ?? 0),
    0,
  );
  // The statement's own value: a value from the plan's app since then is not the statement's
  const app = holdings.find((h) => h.appValue)?.appValue || null;
  const value =
    app && Number(app.value) > 0
      ? valueNow * (Number(app.statementValue) / Number(app.value))
      : valueNow;
  const sinceFirst = Number(returns?.sinceFirst);
  let estimate = null;
  let approximate = false;
  let whole = null;
  if (first && missing.length === 0) {
    estimate = gain;
  } else if (Number.isFinite(sinceFirst) && first && value > 0) {
    // A statement gives a yearly rate once the plan is a year old, else the whole period's
    const years = (Date.parse(latest) - Date.parse(first)) / (365.25 * 24 * 60 * 60 * 1000);
    whole = years > 1 ? (1 + sinceFirst / 100) ** years - 1 : sinceFirst / 100;
    // The money went in bit by bit, not all on the first day: taken as put in evenly over the
    // period, at a steady rate that grows it by `whole` in all, what was put in is
    // value × ln(1 + whole) / whole, and the rest is the gain
    if (whole > -1) {
      const putIn = Math.abs(whole) < 1e-9 ? value : (value * Math.log(1 + whole)) / whole;
      estimate = value - putIn;
      approximate = true;
    }
  }
  return {
    gain: Math.round(gain * 100) / 100,
    estimate: estimate === null ? null : Math.round(estimate * 100) / 100,
    approximate,
    putIn: estimate === null ? null : Math.round((value - estimate) * 100) / 100,
    statements,
    missing,
    returns,
    latest,
    value: Math.round(value * 100) / 100,
    whole,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A value history for accounts added by hand, from their statements, one point a week from the
 * first contribution to `today` ([{ date, value, putIn }], in CAD): the money put in evenly up to
 * the latest statement, growing at the plan's own rate, then the statement's value since. An
 * estimate, until there is a statement for every quarter. Empty when no account has one.
 */
export function planHistory(holdings = [], today = new Date().toISOString().slice(0, 10)) {
  const byAccount = new Map();
  for (const h of holdings) {
    if (h.source !== 'manual') return [];
    byAccount.set(h.accountId, [...(byAccount.get(h.accountId) || []), h]);
  }
  const plans = [];
  for (const own of byAccount.values()) {
    const shown = documentedGain(own);
    const first = shown?.returns?.firstContribution;
    if (!shown || shown.putIn === null || !first || first >= shown.latest) continue;
    const span = (Date.parse(shown.latest) - Date.parse(first)) / DAY_MS;
    const growth = Math.log(shown.value / shown.putIn);
    plans.push({ first, span, value: shown.value, putIn: shown.putIn, growth });
  }
  if (plans.length === 0) return [];
  const start = plans.map((p) => p.first).sort()[0];
  const dates = [];
  for (let t = Date.parse(start); t < Date.parse(today); t += 7 * DAY_MS) {
    dates.push(new Date(t).toISOString().slice(0, 10));
  }
  dates.push(today);
  return dates.map((date) => {
    let value = 0;
    let putIn = 0;
    for (const p of plans) {
      const share = Math.min(
        1,
        Math.max(0, (Date.parse(date) - Date.parse(p.first)) / DAY_MS / p.span),
      );
      // Put in evenly, each part growing from the day it went in: value = putIn ×
      // (e^(g·share) − 1) / (g·share) at a share of the way, with g the whole period's growth
      const part = p.putIn * share;
      const g = p.growth * share;
      value += share === 1 ? p.value : Math.abs(g) < 1e-9 ? part : (part * Math.expm1(g)) / g;
      putIn += part;
    }
    return { date, value: Math.round(value * 100) / 100, putIn: Math.round(putIn * 100) / 100 };
  });
}

/**
 * A group plan account's latest gain, between statements: its value today from the plan's app
 * less all that went into it, from the saved receipts and screenshots of its broker (a total for
 * a year wins over the parts of it). Not final until the next statement. Null without a value from
 * the app, or with nothing saved as put in.
 */
export function planLatestGain(holdings = [], entries = []) {
  const app = holdings.find((h) => h.appValue)?.appValue || null;
  if (!app) return null;
  const putIn = planContributionParts(holdings, entries).reduce(
    (sum, part) => sum + part.amount,
    0,
  );
  if (!(putIn > 0)) return null;
  const value = holdings.reduce(
    (sum, h) => sum + Number(h.quantity || 0) * Number(h.currentPrice ?? h.price ?? 0),
    0,
  );
  const gain = value - putIn;
  return {
    value: Math.round(value * 100) / 100,
    asOf: app.asOf,
    putIn: Math.round(putIn * 100) / 100,
    gain: Math.round(gain * 100) / 100,
    pct: (gain / putIn) * 100,
  };
}

/**
 * What went into a group plan account, from the saved receipts and screenshots of its broker:
 * each amount, oldest year first ([{ year, amount, description }]). A total for a year (a plan's
 * app shows one) wins over the parts of it. A spousal RRSP's are those named spousal.
 */
export function planContributionParts(holdings = [], entries = []) {
  const ticker = String(holdings[0]?.ticker || '');
  const plan = PLAN_ACCOUNTS.find((a) => ticker === a.ticker || ticker.startsWith(`${a.ticker}-`));
  if (!plan) return [];
  const broker = String(holdings[0]?.brokerageName || '')
    .trim()
    .toLowerCase();
  const spousal = plan.key === 'spousal';
  const own = entries.filter(
    (e) =>
      String(e.accountType || '').toUpperCase() === plan.accountType &&
      String(e.institution || '')
        .trim()
        .toLowerCase() === broker &&
      (plan.accountType !== 'RRSP' || /\bspousal\b/i.test(e.description || '') === spousal),
  );
  const parts = [];
  for (const year of [...new Set(own.map((e) => String(e.taxYear)))].sort()) {
    const ofYear = own.filter((e) => String(e.taxYear) === year);
    const totals = ofYear
      .filter((e) => e.mode === 'override')
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    for (const e of totals.length ? [totals[0]] : ofYear) {
      parts.push({
        year: Number(year),
        amount: Math.round(Number(e.amount || 0) * 100) / 100,
        description: e.description || '',
      });
    }
  }
  return parts;
}

/**
 * A broker's group plan accounts side by side: what went in (each amount and the total), the
 * latest statement's value and rate of return, and the value from the plan's app since then with
 * its gain (value less what went in). Each account once, in the plans' order.
 */
export function planComparison(holdings = [], entries = []) {
  return PLAN_ACCOUNTS.map((plan) => {
    const own = holdings.filter((h) => {
      const t = String(h.ticker || '');
      return t === plan.ticker || t.startsWith(`${plan.ticker}-`);
    });
    if (own.length === 0) return null;
    const parts = planContributionParts(own, entries);
    const putIn = Math.round(parts.reduce((sum, p) => sum + p.amount, 0) * 100) / 100;
    const shown = documentedGain(own);
    const rate = statementRate(own);
    const latest = planLatestGain(own, entries);
    return {
      key: plan.key,
      accountId: own[0].accountId,
      label: plan.label,
      parts,
      putIn,
      statement: shown
        ? { value: shown.value, asOf: shown.latest, rateText: statementRateText(rate) }
        : null,
      latest,
    };
  }).filter(Boolean);
}

/**
 * The statement's own rate of return since the first contribution, as it gives it: a yearly rate
 * once the plan is a year old, else the whole period's ({ pct, yearly, since } or null).
 */
export function statementRate(holdings = []) {
  const shown = documentedGain(holdings);
  const pct = Number(shown?.returns?.sinceFirst);
  const since = shown?.returns?.firstContribution;
  if (!shown || shown.returns?.sinceFirst == null || !Number.isFinite(pct) || !since) return null;
  const years = (Date.parse(shown.latest) - Date.parse(since)) / (365.25 * DAY_MS);
  return { pct, yearly: years > 1, since, asOf: shown.latest };
}

/** "+24.4% a year since Jun 6, 2025" / "+14.0% since Jan 30, 2026". */
export function statementRateText(rate) {
  if (!rate) return null;
  const sign = rate.pct >= 0 ? '+' : '−';
  return `${sign}${Math.abs(rate.pct).toFixed(1)}%${rate.yearly ? ' a year' : ''} since ${statementDate(rate.since)}`;
}

/**
 * Each statement's growth in value of the accounts added by hand, with the day it was added:
 * the gain those accounts show on that day ([{ addedOn, growth }]).
 */
export function statementGrowthOf(holdings = []) {
  const byAccount = new Map();
  for (const h of holdings) {
    if (h.source !== 'manual' || !h.growthLog) continue;
    byAccount.set(h.accountId, [...(byAccount.get(h.accountId) || []), h]);
  }
  // The account's gain since its first contribution (exact or estimated), counted on the day its
  // latest statement was added; else each statement's growth on the day it was added
  return [...byAccount.values()].flatMap((own) => {
    const shown = documentedGain(own);
    if (!shown) return [];
    if (shown.estimate !== null) {
      const latest = shown.statements.at(-1);
      return [{ addedOn: latest?.addedOn || null, growth: shown.estimate }];
    }
    return shown.statements.map((item) => ({
      addedOn: item.addedOn || null,
      growth: Number(item.growth || 0),
    }));
  });
}

/**
 * Whether a holding trades on a market, so it has live prices and a market page. A group plan's
 * holdings (GROUP-…) are funds valued from its statements only, so they are kept out of search,
 * the stock price card, the watchlist and live strips, and are not linked to a market page.
 */
export const hasMarketPrice = (ticker) => !/^GROUP-/i.test(String(ticker || ''));

/** A mutual fund holding: a group plan's fund or one its broker calls a mutual fund. */
export const isMutualFund = (holding) =>
  String(holding?.assetType || '').toLowerCase() === 'mutual fund' || !hasMarketPrice(holding?.ticker);
