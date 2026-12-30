import { STRATEGIES, simulate, summarize } from '@/lib/swing/strategy';
import { readRuns } from '@/lib/swing/runs';

export const PAPER_AMOUNTS = [1000, 2000, 5000, 10000];

/**
 * The member's paper trading choices: { start (the moment Start was pressed, ISO; an older start
 * is a day, YYYY-MM-DD, and is read as before; or null), startDay (its New York day), alerts,
 * amount, lastAlerted,
 * and, apart from those, intraday's own: intradayStart (the moment Start was pressed, ISO, or
 * null), intradayAmount,
 * intradayAlerts, intradayLastAlerted (the latest alerted bar's end, ISO), and runs: each V2
 * strategy's own choices (see readRuns) }.
 */
export function readSwingPaper(user) {
  const raw = user?.user_metadata?.swing_paper;
  const value = raw && typeof raw === 'object' ? raw : {};
  const start =
    typeof value.start === 'string' &&
    (/^\d{4}-\d{2}-\d{2}$/.test(value.start) || !Number.isNaN(Date.parse(value.start)))
      ? value.start
      : null;
  return {
    start,
    startDay: start && !/^\d{4}-\d{2}-\d{2}$/.test(start) ? easternToday(Date.parse(start)) : start,
    alerts: value.alerts !== false,
    amount: PAPER_AMOUNTS.includes(Number(value.amount)) ? Number(value.amount) : 1000,
    lastAlerted: typeof value.lastAlerted === 'string' ? value.lastAlerted : null,
    // The moment Start was pressed (ISO); an older value may be a day (YYYY-MM-DD)
    intradayStart:
      typeof value.intradayStart === 'string' && !Number.isNaN(Date.parse(value.intradayStart))
        ? value.intradayStart
        : null,
    intradayAmount: PAPER_AMOUNTS.includes(Number(value.intradayAmount))
      ? Number(value.intradayAmount)
      : 1000,
    intradayAlerts: value.intradayAlerts !== false,
    intradayLastAlerted:
      typeof value.intradayLastAlerted === 'string' ? value.intradayLastAlerted : null,
    runs: readRuns(value.runs),
  };
}

/** The choices as they are kept: startDay is worked out from start when read, not stored. */
export function storedSwingPaper({ startDay: _startDay, ...value }) {
  return value;
}

/** Today in New York, as YYYY-MM-DD. */
export function easternToday(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(now));
}

/**
 * Each strategy's paper trading from the start day (or, before it is started, today's setups
 * only): { [key]: { label, description, symbols, summary, open, trades, months, setupsToday,
 * watch, asOf } }.
 */
export function paperReport(prices, start) {
  return Object.fromEntries(
    Object.values(STRATEGIES).map((s) => {
      const aligned = prices[s.key];
      const run = simulate(aligned, { slots: s.slots, start: start || aligned.days.at(-1) });
      return [
        s.key,
        {
          key: s.key,
          label: s.label,
          description: s.description,
          symbols: s.symbols,
          slots: s.slots,
          summary: start ? summarize(run) : null,
          open: start ? run.open : [],
          trades: start ? [...run.trades].reverse() : [],
          months: start
            ? Object.entries(run.months).map(([month, g]) => ({ month, returnPct: (g - 1) * 100 }))
            : [],
          setupsToday: run.setupsToday,
          watch: run.watch,
          asOf: aligned.days.at(-1) ?? null,
        },
      ];
    }),
  );
}

/**
 * The paper buys and sells made at `day`'s close across the strategies, for the day's alert:
 * [{ strategy, kind: 'buy' | 'sell', symbol, price, returnPct?, days? }].
 */
export function paperEventsOn(report, day) {
  const events = [];
  for (const [key, s] of Object.entries(report)) {
    for (const t of s.trades) {
      if (t.sellDate === day) {
        events.push({
          strategy: key,
          kind: 'sell',
          symbol: t.symbol,
          price: t.sellPrice,
          returnPct: t.returnPct,
          days: t.days,
        });
      }
    }
    for (const t of s.open) {
      if (t.buyDate === day)
        events.push({ strategy: key, kind: 'buy', symbol: t.symbol, price: t.buyPrice });
    }
  }
  return events;
}

const ticker = (symbol) => symbol.replace(/\.TO$/, '');
const signed = (pct) => `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;

/** The day's alert: { title, body }, or null when there were no paper trades. */
export function paperAlert(events) {
  if (events.length === 0) return null;
  const line = (e) =>
    e.kind === 'buy'
      ? `Buy ${ticker(e.symbol)} at $${e.price.toFixed(2)} (${STRATEGIES[e.strategy].label})`
      : `Sell ${ticker(e.symbol)} at $${e.price.toFixed(2)}, ${signed(e.returnPct)} in ${e.days} day${e.days === 1 ? '' : 's'} (${STRATEGIES[e.strategy].label})`;
  const buys = events.filter((e) => e.kind === 'buy').length;
  const sells = events.length - buys;
  const parts = [
    buys && `${buys} buy${buys === 1 ? '' : 's'}`,
    sells && `${sells} sell${sells === 1 ? '' : 's'}`,
  ];
  return {
    title: `Paper trades at the close: ${parts.filter(Boolean).join(', ')}`,
    body: events.map(line).join('\n'),
  };
}
