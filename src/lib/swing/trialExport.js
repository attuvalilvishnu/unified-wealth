/**
 * The paper-trading trial export: one ZIP of files for each review, always cumulative, from the
 * trial's first session to the latest completed one. Built from the strategies' replays, the
 * finished days kept in the database, the bar arrivals and the jobs' run records, never from
 * an earlier export. Paper trading only; it reads and reports, and changes nothing.
 */
import { zipSync, strToU8 } from 'fflate';
import { easternDayOf } from '@/lib/swing/clock';

export const EXPORT_FILES = [
  'export-info.json',
  'trades.csv',
  'daily-summary.csv',
  'signals-and-executions.json',
  'cron-and-error-logs.txt',
  'strategy-config.json',
];

const EXIT_REASONS = {
  stop: 'stop-loss',
  trail: 'trailing stop',
  target: 'target',
  time: 'time limit',
  bounce: 'strategy exit',
  close: 'end-of-day close',
  limit: 'daily loss limit',
};

const PROFILE = { medium: 'Medium risk', higher: 'Higher risk' };

// ---- CSV -------------------------------------------------------------------------------------

const cell = (v) => {
  if (v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v))) return '';
  const s = typeof v === 'number' ? String(Math.round(v * 1e6) / 1e6) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Rows of objects as CSV with the given columns, in order. */
export function toCsv(columns, rows) {
  return [columns.join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join(
    '\n',
  );
}

// ---- The trial's span ------------------------------------------------------------------------

/**
 * The trial's span: { trialStartDate, exportDate, tradingDaysCompleted, cumulativeCoverage,
 * dataThrough, fileName }. `sessions` are the market's sessions ([{ day, close (seconds) }]);
 * the trial starts at the first session that closes after the earliest Start, and a session
 * counts once it has closed.
 */
export function trialSpan(starts, sessions, now) {
  const first = starts.filter(Boolean).sort()[0] ?? null;
  const firstMs = first ? Date.parse(first) : null;
  const done = firstMs
    ? sessions
        .filter((s) => s.close * 1000 > firstMs && s.close * 1000 <= now)
        .sort((a, b) => (a.day < b.day ? -1 : 1))
    : [];
  const exportDate = easternDayOf(now);
  return {
    trialStartedAt: first,
    trialStartDate: done[0]?.day ?? null,
    exportDate,
    tradingDaysCompleted: done.length,
    cumulativeCoverage: done.length
      ? `Day 1 through Day ${done.length}`
      : 'No completed trading day yet',
    dataThrough: done.at(-1)?.day ?? null,
    days: done.map((s) => s.day),
    fileName: `paper-trading-export-${exportDate}.zip`,
  };
}

// ---- Trades ----------------------------------------------------------------------------------

export const TRADE_COLUMNS = [
  'strategy',
  'profile',
  'symbol',
  'status',
  'signal_time',
  'signal_price',
  'buy_time',
  'buy_price',
  'sell_time',
  'sell_price',
  'quantity',
  'position_size',
  'entry_reason',
  'exit_reason',
  'transaction_costs',
  'gross_pnl',
  'realised_pnl',
  'unrealised_pnl',
  'return_pct',
  'held',
  'sold_at_open_gap',
  'stop_and_target_same_bar',
  'price_bars',
  'bar_observed_at',
  'fill_bar',
  'source',
  'notes',
];

const exitText = (code) => (code ? `${EXIT_REASONS[code] || code} (${code})` : null);

function swingV1Trades(report) {
  const rows = [];
  for (const [list, p] of Object.entries(report || {})) {
    const base = {
      strategy: 'Swing V1',
      profile: PROFILE[list] || p.label,
      entry_reason: 'V1 rules: a short dip in an uptrend, bought at the close',
      source: 'replay of daily prices',
      notes: 'V1 works in percentages: quantity, costs and money P&L are not modelled',
    };
    for (const t of p.trades || [])
      rows.push({
        ...base,
        symbol: t.symbol,
        status: 'closed',
        buy_time: t.buyDate,
        buy_price: t.buyPrice,
        sell_time: t.sellDate,
        sell_price: t.sellPrice,
        exit_reason: exitText(t.reason),
        return_pct: t.returnPct,
        held: t.days != null ? `${t.days} days` : null,
      });
    for (const t of p.open || [])
      rows.push({
        ...base,
        symbol: t.symbol,
        status: 'open',
        buy_time: t.buyDate,
        buy_price: t.buyPrice,
        return_pct: t.returnPct,
        held: t.days != null ? `${t.days} days` : null,
      });
  }
  return rows;
}

function swingV2Trades(key, report) {
  const rows = [];
  const name = `Swing ${report.label}`;
  for (const [list, p] of Object.entries(report.portfolios || {})) {
    const reason =
      report.version?.entry === 'recovery'
        ? `${report.name}: a dip, then a recovery close confirmed it`
        : `${report.name}: a short dip in an uptrend`;
    const base = { strategy: name, profile: PROFILE[list] || p.label, source: 'replay of prices' };
    for (const t of p.trades || [])
      rows.push({
        ...base,
        symbol: t.symbol,
        status: 'closed',
        signal_time: t.signalDay,
        signal_price: t.signalPrice,
        buy_time: t.buyTime || t.buyDay,
        buy_price: t.buyPrice,
        sell_time: t.sellTime || t.sellDay,
        sell_price: t.sellPrice,
        quantity: t.qty,
        position_size: t.qty * t.buyPrice,
        entry_reason: reason,
        exit_reason: exitText(t.reason),
        transaction_costs: t.fees,
        gross_pnl: t.gross,
        realised_pnl: t.net,
        return_pct: t.returnPct,
        held: t.days != null ? `${t.days} sessions` : null,
        sold_at_open_gap: t.gap,
        stop_and_target_same_bar: t.ambiguous,
        price_bars: t.resolution,
      });
    for (const t of p.open || [])
      rows.push({
        ...base,
        symbol: t.symbol,
        status: 'open',
        signal_time: t.signalDay,
        buy_time: t.buyTime || t.buyDay,
        buy_price: t.buyPrice,
        quantity: t.qty,
        position_size: t.qty * t.buyPrice,
        entry_reason: reason,
        unrealised_pnl: t.pnl,
        return_pct: t.returnPct,
        held: t.days != null ? `${t.days} sessions` : null,
        notes: `stop ${t.stop}${t.target ? `, target ${t.target}` : ''}${t.trailOn ? ', trailing' : ''}`,
      });
  }
  return rows;
}

function intradayV1Trades(report) {
  const base = {
    strategy: 'Intraday V1',
    profile: 'Intraday',
    entry_reason: 'Opening-range breakout: a 5-minute close above the 9:30-9:55 range',
    source: 'saved days and replay of 5-minute bars',
    notes: 'V1 works in percentages: quantity, costs and money P&L are not modelled',
  };
  return [
    ...(report?.trades || []).map((t) => ({
      ...base,
      symbol: t.symbol,
      status: 'closed',
      buy_time: t.buyTime,
      buy_price: t.buyPrice,
      sell_time: t.sellTime,
      sell_price: t.sellPrice,
      exit_reason: exitText(t.reason),
      return_pct: t.returnPct,
      sold_at_open_gap: t.gap ?? false,
    })),
    ...(report?.open || []).map((t) => ({
      ...base,
      symbol: t.symbol,
      status: 'open',
      buy_time: t.buyTime,
      buy_price: t.buyPrice,
      return_pct: t.returnPct,
    })),
  ];
}

function intradayV2Trades(report) {
  const base = {
    strategy: 'Intraday V2',
    profile: 'Intraday',
    entry_reason: 'Opening-range breakout confirmed by volume and VWAP, bought at the next bar',
    source: 'saved days and replay of 5-minute bars',
  };
  return [
    ...(report?.trades || []).map((t) => ({
      ...base,
      symbol: t.symbol,
      status: 'closed',
      signal_time: t.signalTime,
      signal_price: t.signalPrice,
      buy_time: t.buyTime,
      buy_price: t.buyPrice,
      sell_time: t.sellTime,
      sell_price: t.sellPrice,
      quantity: t.qty,
      position_size: t.qty * t.buyPrice,
      exit_reason: exitText(t.reason),
      transaction_costs: t.fees,
      gross_pnl: t.gross,
      realised_pnl: t.net,
      return_pct: t.returnPct,
      held: t.minutes != null ? `${t.minutes} minutes` : null,
      sold_at_open_gap: t.gap,
      bar_observed_at: t.arrival?.observedAt ?? null,
      fill_bar: t.arrival?.eligible ?? null,
    })),
    ...(report?.open || []).map((t) => ({
      ...base,
      symbol: t.symbol,
      status: 'open',
      signal_time: t.signalTime,
      buy_time: t.buyTime,
      buy_price: t.buyPrice,
      quantity: t.qty,
      position_size: t.qty * t.buyPrice,
      unrealised_pnl: t.pnl,
      return_pct: t.returnPct,
      bar_observed_at: t.arrival?.observedAt ?? null,
      fill_bar: t.arrival?.eligible ?? null,
    })),
  ];
}

/** Every paper trade of every strategy, open or closed. */
export function tradeRows(data) {
  const rows = [
    ...swingV1Trades(data.swingV1),
    ...Object.entries(data.swingV2 || {}).flatMap(([k, r]) => swingV2Trades(k, r)),
    ...intradayV1Trades(data.intradayV1),
    ...intradayV2Trades(data.intradayV2),
  ];
  return rows;
}

// ---- Daily summary ---------------------------------------------------------------------------

export const SUMMARY_COLUMNS = [
  'date',
  'strategy',
  'profile',
  'starting_capital',
  'ending_capital',
  'daily_pnl',
  'daily_return_pct',
  'open_positions',
  'closed_trades',
  'closed_trades_to_date',
  'win_rate_pct',
  'profit_factor',
  'max_drawdown_pct',
  'rejected_signal_checks',
  'notes',
];

/** Win rate and profit factor of results (money or percentages) so far. */
function outcomes(results) {
  const wins = results.filter((x) => x > 0);
  const gains = wins.reduce((a, b) => a + b, 0);
  const losses = -results.filter((x) => x < 0).reduce((a, b) => a + b, 0);
  return {
    winRate: results.length ? (wins.length / results.length) * 100 : null,
    profitFactor: losses > 0 ? gains / losses : gains > 0 ? 'no losses yet' : null,
  };
}

/**
 * One row per day for one strategy and list. `days` are the trial's completed days; `equity` is
 * { day: value } when the strategy keeps money (null otherwise); `closedOn(day)` the results of
 * the trades sold that day; `openAt(day)` the positions held at its close; `rejected(day)` the
 * signals not bought.
 */
function dailyRows({ strategy, profile, days, amount, equity, closedOn, openAt, rejected, notes }) {
  const rows = [];
  let prev = amount;
  let peak = amount;
  let worst = 0;
  const results = [];
  for (const day of days) {
    const end = equity ? (equity[day] ?? prev) : null;
    if (end !== null) {
      peak = Math.max(peak, end);
      worst = Math.min(worst, (end / peak - 1) * 100);
    }
    const closed = closedOn(day);
    results.push(...closed);
    const { winRate, profitFactor } = outcomes(results);
    rows.push({
      date: day,
      strategy,
      profile,
      starting_capital: equity ? prev : null,
      ending_capital: end,
      daily_pnl: end !== null ? end - prev : null,
      daily_return_pct: end !== null && prev ? (end / prev - 1) * 100 : null,
      open_positions: openAt(day),
      closed_trades: closed.length,
      closed_trades_to_date: results.length,
      win_rate_pct: winRate,
      profit_factor: profitFactor,
      max_drawdown_pct: equity ? worst : null,
      rejected_signal_checks: rejected(day),
      notes,
    });
    if (end !== null) prev = end;
  }
  return rows;
}

const dayOf = (v) => (v ? (v.length > 10 ? easternDayOf(Date.parse(v)) : v) : null);

/** One row per strategy, list and completed trial day. */
export function summaryRows(data, span, amounts) {
  const days = span.days;
  const rows = [];
  for (const [list, p] of Object.entries(data.swingV1 || {})) {
    const trades = p.trades || [];
    rows.push(
      ...dailyRows({
        strategy: 'Swing V1',
        profile: PROFILE[list] || p.label,
        days,
        amount: amounts.swingV1,
        equity: null,
        closedOn: (d) => trades.filter((t) => t.sellDate === d).map((t) => t.returnPct),
        openAt: (d) =>
          trades.filter((t) => t.buyDate <= d && t.sellDate > d).length +
          (p.open || []).filter((t) => t.buyDate <= d).length,
        rejected: () => null,
        notes: 'V1 works in percentages: capital and drawdown are not modelled; results by return',
      }),
    );
  }
  for (const r of Object.values(data.swingV2 || {})) {
    for (const [list, p] of Object.entries(r.portfolios || {})) {
      const trades = p.trades || [];
      const equity = Object.fromEntries((p.equity || []).map((e) => [e.day, e.equity]));
      const log = p.signalLog || [];
      rows.push(
        ...dailyRows({
          strategy: `Swing ${r.label}`,
          profile: PROFILE[list] || p.label,
          days,
          amount: r.settings?.amount ?? null,
          equity,
          closedOn: (d) => trades.filter((t) => t.sellDay === d).map((t) => t.net),
          openAt: (d) =>
            trades.filter((t) => t.buyDay <= d && t.sellDay > d).length +
            (p.open || []).filter((t) => t.buyDay <= d).length,
          rejected: (d) => log.filter((x) => x.day === d && x.state !== 'buy').length,
          notes: null,
        }),
      );
    }
  }
  if (data.intradayV1) {
    const trades = data.intradayV1.trades || [];
    const daily = Object.fromEntries((data.intradayV1Days || []).map((d) => [d.day, d.returnPct]));
    let value = amounts.intradayV1;
    const equity = {};
    for (const d of days) {
      if (daily[d] !== undefined) value *= 1 + daily[d] / 100;
      equity[d] = value;
    }
    rows.push(
      ...dailyRows({
        strategy: 'Intraday V1',
        profile: 'Intraday',
        days,
        amount: amounts.intradayV1,
        equity,
        closedOn: (d) => trades.filter((t) => dayOf(t.sellTime) === d).map((t) => t.returnPct),
        openAt: () => 0,
        rejected: () => null,
        notes: "V1 works in percentages: capital is the amount grown by each day's return",
      }),
    );
  }
  if (data.intradayV2) {
    const r = data.intradayV2;
    const trades = r.trades || [];
    const equity = Object.fromEntries((r.days || []).map((d) => [d.day, d.equity]));
    const log = data.intradayV2Replay?.signalLog || [];
    rows.push(
      ...dailyRows({
        strategy: 'Intraday V2',
        profile: 'Intraday',
        days,
        amount: r.settings?.amount ?? null,
        equity,
        closedOn: (d) => trades.filter((t) => t.day === d).map((t) => t.net),
        openAt: () => 0,
        rejected: (d) => log.filter((x) => x.day === d && x.state !== 'signal').length,
        notes: null,
      }),
    );
  }
  return rows;
}

// ---- Signals and executions ------------------------------------------------------------------

/**
 * Each Intraday V2 buy checked against its signal: bought at a bar that started at or after the
 * signal bar ended, and after the bar was observed when an observation was recorded.
 */
export function fillChecks(trades) {
  return (trades || []).map((t) => {
    const signalEnd = Date.parse(t.signalTime);
    const buy = Date.parse(t.buyTime);
    const processed = t.arrival?.processed ? Date.parse(t.arrival.processed) : null;
    const afterSignal = buy >= signalEnd;
    const afterObserved = processed === null ? null : buy > processed;
    return {
      symbol: t.symbol,
      signalBarEnd: t.signalTime,
      intendedPrice: t.signalPrice,
      observedAt: t.arrival?.observedAt ?? null,
      processedAt: t.arrival?.processed ?? null,
      fillBar: t.buyTime,
      fillPrice: t.buyPrice,
      slippageFromSignalPct: t.signalPrice ? (t.buyPrice / t.signalPrice - 1) * 100 : null,
      boughtAfterSignalBar: afterSignal,
      boughtAfterObservation: afterObserved,
      ok: afterSignal && afterObserved !== false,
    };
  });
}

/**
 * The saved Intraday V2 days against a full replay of the same days: every saved trade should be
 * found in the replay with the same times and prices. Returns { checkedDays, matched, mismatches }.
 */
export function reconcile(savedRows, replayTrades) {
  const key = (t) => `${t.symbol}|${t.buyTime}|${t.sellTime}`;
  const replay = new Map((replayTrades || []).map((t) => [key(t), t]));
  const mismatches = [];
  let matched = 0;
  for (const row of savedRows || []) {
    const saved = Array.isArray(row.trades) ? row.trades : [];
    const replayDay = (replayTrades || []).filter((t) => t.day === row.day);
    for (const t of saved) {
      const r = replay.get(key(t));
      if (!r) mismatches.push({ day: row.day, symbol: t.symbol, issue: 'saved, not in replay' });
      else if (
        Math.abs(r.buyPrice - t.buyPrice) > 1e-9 ||
        Math.abs(r.sellPrice - t.sellPrice) > 1e-9
      )
        mismatches.push({ day: row.day, symbol: t.symbol, issue: 'prices differ' });
      else matched += 1;
    }
    const savedKeys = new Set(saved.map(key));
    for (const t of replayDay)
      if (!savedKeys.has(key(t)))
        mismatches.push({ day: row.day, symbol: t.symbol, issue: 'in replay, not saved' });
  }
  return { checkedDays: (savedRows || []).length, matched, mismatches };
}

const within = (days) => {
  const set = new Set(days);
  return (x) => set.has(dayOf(x.day || x.time || x.signalDay || x.sellDay));
};

export function signalsAndExecutions(data, span) {
  const inTrial = within(span.days);
  const swing = {};
  for (const [key, r] of Object.entries(data.swingV2 || {})) {
    swing[key] = Object.fromEntries(
      Object.entries(r.portfolios || {}).map(([list, p]) => [
        list,
        {
          signals: (p.signalLog || []).filter(inTrial),
          events: (p.events || []).filter(inTrial),
          cancelledAtOpen: (p.cancelled || []).filter(inTrial),
          waitingForNextOpen: p.pending || [],
          recoveryCandidates: p.candidates || [],
        },
      ]),
    );
  }
  const v2 = data.intradayV2 || {};
  const replay = data.intradayV2Replay || {};
  return {
    ...exportInfo(span),
    notes: [
      'Signals are every signal on a completed trial day with its state: bought (buy/signal) or the reason it was not.',
      'Intraday V2 fills: a buy must be at a bar starting at or after the signal bar ended, and after the bar was first observed when that was recorded.',
      'Rejected signal checks: Swing V2 checks each stock once at each close; Intraday V2 checks a breakout again at every 5-minute close above the opening range, so a stock held back for several bars counts once per bar.',
      'V1 strategies do not record rejected signals.',
    ],
    swing,
    intradayV2: {
      arrivals: v2.arrivals ?? null,
      liveSignalsWithoutArrivalRecord: replay.arrivalGaps ?? null,
      signals: (replay.signalLog || []).filter(inTrial),
      events: (replay.events || []).filter(inTrial),
      fills: fillChecks((v2.trades || []).filter(inTrial)),
      dailyLossLimit: (replay.events || []).filter((e) => e.kind === 'limit').filter(inTrial),
      notBoughtBeforeTheClose: (replay.unfilled || []).filter(inTrial),
      skippedDaysAndSymbols: (replay.skipped || []).filter(inTrial),
      reconciliation: reconcile(data.intradayV2Saved, replay.trades),
      feed: v2.feed ?? null,
    },
    intradayV1: {
      skippedDaysAndSymbols: (data.intradayV1?.skipped || []).filter(inTrial),
    },
  };
}

// ---- Cron and error logs ---------------------------------------------------------------------

/** Warnings from the jobs' run records: failures, overlapping runs, two runs in one slot. */
export function jobWarnings(runs) {
  const out = [];
  const byJob = {};
  for (const r of runs || []) (byJob[r.job] ||= []).push(r);
  for (const [job, list] of Object.entries(byJob)) {
    list.sort((a, b) => (a.started_at < b.started_at ? -1 : 1));
    const slots = new Map();
    list.forEach((r, k) => {
      if (r.outcome === 'failed')
        out.push(
          `FAILED ${job} at ${r.started_at}: HTTP ${r.http_status} ${r.details?.error || ''}`.trim(),
        );
      for (const p of r.details?.problems || [])
        out.push(
          `PROBLEM ${job} at ${r.started_at}: ${p.run} ${p.kind}${p.symbols ? ` (${p.symbols.join(', ')})` : ''}${p.message ? `: ${p.message}` : ''}`,
        );
      const prev = list[k - 1];
      if (prev && Date.parse(r.started_at) < Date.parse(prev.finished_at))
        out.push(
          `OVERLAP ${job}: a run started at ${r.started_at} before the one from ${prev.started_at} finished`,
        );
      const slot = Math.floor(Date.parse(r.started_at) / 300000);
      if (slots.has(slot) && r.outcome !== 'skipped')
        out.push(
          `DUPLICATE ${job}: two runs in the 5 minutes from ${new Date(slot * 300000).toISOString()}`,
        );
      if (r.outcome !== 'skipped') slots.set(slot, true);
    });
  }
  return out;
}

export function cronLog(data, span) {
  const lines = [];
  const info = exportInfo(span);
  lines.push('Paper trading: cron and error logs');
  for (const [k, v] of Object.entries(info)) lines.push(`${k}: ${v ?? ''}`);
  lines.push('');
  lines.push('== Warnings ==');
  const warnings = [...jobWarnings(data.jobRuns), ...(data.loadProblems || [])];
  if (data.jobRuns === null)
    warnings.push('Run records could not be read (migration 0032 not applied, or a read failed).');
  if (data.cronHistory === null) warnings.push('The scheduler history could not be read.');
  const v2 = data.intradayV2;
  if (v2 && v2.arrivals !== 'recorded')
    warnings.push(
      `Intraday V2 arrival times: ${v2.arrivals} (live signals without a record: ${data.intradayV2Replay?.arrivalGaps ?? 'unknown'})`,
    );
  for (const r of Object.values(data.swingV2 || {})) {
    if (r.failed?.length)
      warnings.push(`Swing ${r.label}: daily prices not read for ${r.failed.join(', ')}`);
    if (r.hourlyFailed?.length)
      warnings.push(`Swing ${r.label}: hourly prices not read for ${r.hourlyFailed.join(', ')}`);
  }
  if (v2?.feed?.missing?.length)
    warnings.push(`Intraday V2: no prices for ${v2.feed.missing.join(', ')}`);
  if (v2?.feed?.stale?.length)
    warnings.push(`Intraday V2: stale prices for ${v2.feed.stale.join(', ')}`);
  lines.push(...(warnings.length ? warnings : ['None']));
  lines.push('');
  lines.push(
    '== App runs (one line per run: job, started, finished, HTTP status, outcome, details) ==',
  );
  for (const r of data.jobRuns || [])
    lines.push(
      [
        r.job,
        r.started_at,
        r.finished_at,
        r.http_status,
        r.outcome,
        JSON.stringify(r.details || {}),
      ].join(' | '),
    );
  if (!data.jobRuns?.length) lines.push('No runs recorded.');
  lines.push('');
  lines.push('== Scheduler triggers (job, status, started, ended) ==');
  for (const r of data.cronHistory || [])
    lines.push([r.jobname, r.status, r.start_time, r.end_time].join(' | '));
  if (!data.cronHistory?.length) lines.push('No triggers recorded.');
  return lines.join('\n');
}

// ---- Config and info -------------------------------------------------------------------------

export function exportInfo(span) {
  return {
    trial_start_date: span.trialStartDate,
    trial_started_at: span.trialStartedAt,
    export_date: span.exportDate,
    trading_days_completed: span.tradingDaysCompleted,
    cumulative_coverage: span.cumulativeCoverage,
    data_through: span.dataThrough,
  };
}

/** All the files, and the ZIP of them as bytes. */
export function buildTrialExport(data, { now, commit, config, settingsSummary, sessions }) {
  const starts = Object.values(settingsSummary).map((s) => s.start);
  const span = trialSpan(starts, sessions, now);
  const amounts = {
    swingV1: settingsSummary.swingV1?.amount ?? null,
    intradayV1: settingsSummary.intradayV1?.amount ?? null,
  };
  const info = {
    ...exportInfo(span),
    generated_at: new Date(now).toISOString(),
    app_commit: commit,
    files: EXPORT_FILES,
    paper_trading_only: true,
  };
  const files = {
    'export-info.json': JSON.stringify(info, null, 2),
    'trades.csv': toCsv(TRADE_COLUMNS, tradeRows(data)),
    'daily-summary.csv': toCsv(SUMMARY_COLUMNS, summaryRows(data, span, amounts)),
    'signals-and-executions.json': JSON.stringify(signalsAndExecutions(data, span), null, 2),
    'cron-and-error-logs.txt': cronLog(data, span),
    'strategy-config.json': JSON.stringify(
      { ...info, startsAndCapital: settingsSummary, ...config },
      null,
      2,
    ),
  };
  const zip = zipSync(
    Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])),
    { level: 6 },
  );
  return { fileName: span.fileName, span, files, zip };
}
