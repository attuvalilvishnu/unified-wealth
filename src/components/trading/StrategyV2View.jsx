'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Modal } from '@/components/common/Modal';
import { PillSwitch } from '@/components/common/PillSwitch';
import { PlanSheet } from '@/components/calculator/PlanSheet';
import guideStyles from './SwingRulesGuide.module.css';
import styles from './SwingView.module.css';
import v2 from './StrategyV2.module.css';

const PAGE = 10;
const AMOUNTS = [1000, 2000, 5000, 10000];

const money = (n, { signed = false } = {}) => {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const text = Math.abs(n).toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    maximumFractionDigits: Math.abs(n) >= 1000 ? 0 : 2,
  });
  return signed ? `${n >= 0 ? '+' : '−'}${text}` : n < 0 ? `−${text}` : text;
};
const pct = (n, { signed = true, digits = 1 } = {}) =>
  n === null || n === undefined || Number.isNaN(n)
    ? '—'
    : `${signed && n >= 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(digits)}%`;
const tone = (n) => (n > 0 ? styles.up : n < 0 ? styles.down : '');
const usd = (n) => (n == null ? '—' : `$${Number(n).toFixed(2)}`);
const tick = (s) => s.replace(/\.TO$/, '');
const qtyText = (q) => (q >= 10 ? q.toFixed(1) : q.toFixed(3));
const shortDay = (iso) =>
  iso
    ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-CA', {
        month: 'short',
        day: 'numeric',
      })
    : '—';
const longDay = (iso) =>
  iso
    ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-CA', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '—';
const clock = (iso) =>
  iso
    ? new Date(iso).toLocaleTimeString('en-US', {
        timeZone: 'America/New_York',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '—';
const nyDay = (iso) =>
  new Date(iso).toLocaleDateString('en-CA', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
// A start: the moment pressed, in New York time (V1 swing keeps only its day)
const startedAt = (iso) =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso) ? longDay(iso) : `${nyDay(iso)}, ${clock(iso)}`;
const factor = (n) => (n == null ? '—' : n.toFixed(2));

const REASON = {
  stop: 'stop',
  trail: 'trailing stop',
  target: 'target',
  time: 'time up',
  close: 'at the close',
  limit: 'loss limit',
};

function Reason({ reason, gap }) {
  return (
    <span className={v2[`reason_${reason}`]}>
      {REASON[reason] || reason}
      {gap && <span className={v2.phoneHide}> (opened past it)</span>}
    </span>
  );
}

/** Start, or the running controls: since when, the money, alerts, pause and stop. */
function RunControls({ run, title, lead, perList, saving, error, saveRun, onStop }) {
  if (!run.start) {
    return (
      <Card title={title}>
        <p className={styles.lead}>{lead}</p>
        <div className={styles.controls}>
          <span className={styles.controlLabel}>
            {perList ? 'Pretend amount per list' : 'Pretend amount'}
          </span>
          <PillSwitch
            label="Pretend amount"
            value={run.amount}
            options={AMOUNTS.map((a) => [a, money(a)])}
            onChange={(amount) => saveRun({ amount })}
            disabled={saving}
          />
        </div>
        <Button
          variant="primary"
          onClick={() => saveRun({ action: 'start', amount: run.amount })}
          disabled={saving}
        >
          Start now
        </Button>
        {error && <p className={styles.error}>{error}</p>}
      </Card>
    );
  }
  return (
    <>
      <div className={styles.controls}>
        <span className={styles.since}>
          Since {startedAt(run.start)} New York time · {money(run.amount)}
          {perList ? ' per list' : ''}
        </span>
        <PillSwitch
          label="Alerts"
          value={run.alerts}
          options={[
            [true, 'Alerts on'],
            [false, 'Alerts off'],
          ]}
          onChange={(alerts) => saveRun({ alerts })}
          disabled={saving}
        />
        <Button
          size="sm"
          onClick={() => saveRun({ action: run.paused ? 'resume' : 'pause' })}
          disabled={saving}
        >
          {run.paused ? 'Resume buys' : 'Pause buys'}
        </Button>
        <Button size="sm" onClick={onStop} disabled={saving}>
          Stop
        </Button>
        {error && <p className={styles.error}>{error}</p>}
      </div>
      {run.paused && (
        <p className={v2.banner}>
          New buys paused since {startedAt(run.pauses.find((p) => !p.to).from)}. Open trades are
          still sold by their stops, targets and time limit.
        </p>
      )}
    </>
  );
}

function StopModal({ open, onClose, onConfirm, saving, what }) {
  return (
    <Modal open={open} onClose={onClose} title={`Stop ${what}?`}>
      <div className={styles.confirm}>
        <p>
          {what} stops, and its paper trades are cleared. You can start it again from any moment
          after. The other strategies keep going.
        </p>
        <div className={styles.confirmActions}>
          <Button onClick={onClose}>Keep going</Button>
          <Button variant="danger" disabled={saving} onClick={onConfirm}>
            Stop and clear
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** A portfolio's money and record. */
function PortfolioStats({ sum }) {
  return (
    <>
      <div className={styles.result}>
        <span className={`${styles.big} ${tone(sum.returnPct)} tabular-nums`}>
          {money(sum.value - sum.startCapital, { signed: true })}
        </span>
        <span className={`${tone(sum.returnPct)} tabular-nums`}>
          {pct(sum.returnPct, { digits: 2 })} on {money(sum.startCapital)}
        </span>
      </div>
      <dl className={`${v2.stats3} tabular-nums`}>
        <div>
          <dt>Value now</dt>
          <dd>{money(sum.value)}</dd>
        </div>
        <div>
          <dt>Cash</dt>
          <dd>{money(sum.cash)}</dd>
        </div>
        <div>
          <dt>In trades</dt>
          <dd>{money(sum.invested)}</dd>
        </div>
        <div>
          <dt>Realised</dt>
          <dd className={tone(sum.realised)}>{money(sum.realised, { signed: true })}</dd>
        </div>
        <div>
          <dt>Unrealised</dt>
          <dd className={tone(sum.unrealised)}>{money(sum.unrealised, { signed: true })}</dd>
        </div>
        <div>
          <dt>Deepest fall</dt>
          <dd>{pct(sum.worstDropPct)}</dd>
        </div>
        <div>
          <dt>Trades closed</dt>
          <dd>{sum.trades}</dd>
        </div>
        <div>
          <dt>Right</dt>
          <dd>{pct(sum.rightPct, { signed: false, digits: 0 })}</dd>
        </div>
        <div>
          <dt>Avg win / loss</dt>
          <dd>
            {pct(sum.avgWinPct)} / {pct(sum.avgLossPct)}
          </dd>
        </div>
      </dl>
    </>
  );
}

/** Stop, target and trailing stop of an open trade. */
function Levels({ t }) {
  return (
    <span className={v2.levels}>
      <span className={t.trailOn ? v2.levelTrail : v2.levelStop}>
        {t.trailOn ? 'Trail' : 'Stop'} {usd(t.stop)}
      </span>
      {t.target && <span className={v2.levelTarget}>Target {usd(t.target)}</span>}
    </span>
  );
}

/** Open trades and closed ones (10 at a time), for a swing or intraday portfolio. */
function Trades({ title, className, open, trades, intraday, children }) {
  const [shown, setShown] = useState(PAGE);
  if (open.length === 0 && trades.length === 0) {
    return (
      <Card title={title} compact className={className}>
        <p className={styles.note}>
          No trades yet. Each paper buy and sell shows here{intraday ? ' within 5 minutes' : ''}.
        </p>
        {children}
      </Card>
    );
  }
  return (
    <Card title={title} className={className}>
      <h3 className={styles.subhead}>Open ({open.length})</h3>
      {open.length === 0 ? (
        <p className={styles.note}>None open.</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={`${styles.table} tabular-nums`}>
            <thead>
              <tr>
                <th scope="col">Stock</th>
                <th scope="col">Bought</th>
                <th scope="col" className={`${styles.num} ${v2.phoneHide}`}>
                  Now
                </th>
                <th scope="col" className={`${styles.num} ${v2.phoneHide}`}>
                  Shares
                </th>
                <th scope="col" className={styles.num}>
                  Result
                </th>
                <th scope="col">Exits</th>
              </tr>
            </thead>
            <tbody>
              {open.map((t) => (
                <tr key={`${t.symbol}-${t.buyTime}`}>
                  <td>
                    <Link href={`/positions/${encodeURIComponent(t.symbol)}`}>
                      {tick(t.symbol)}
                    </Link>
                    {!intraday && <span className={styles.under}>day {t.days + 1} of 5</span>}
                  </td>
                  <td>
                    {intraday ? clock(t.buyTime) : shortDay(t.buyDay)}
                    <span className={styles.under}>{usd(t.buyPrice)}</span>
                  </td>
                  <td className={`${styles.num} ${v2.phoneHide}`}>{usd(t.price)}</td>
                  <td className={`${styles.num} ${v2.phoneHide}`}>{qtyText(t.qty)}</td>
                  <td className={`${styles.num} ${tone(t.returnPct)}`}>
                    {pct(t.returnPct)}
                    <span className={styles.under}>{money(t.pnl, { signed: true })}</span>
                  </td>
                  <td>
                    <Levels t={t} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3 className={styles.subhead}>Closed ({trades.length})</h3>
      {trades.length === 0 ? (
        <p className={styles.note}>None closed yet.</p>
      ) : (
        <>
          <div className={styles.tableWrap}>
            <table className={`${styles.table} tabular-nums`}>
              <thead>
                <tr>
                  <th scope="col">Stock</th>
                  <th scope="col">Bought</th>
                  <th scope="col">Sold</th>
                  <th scope="col" className={`${styles.num} ${v2.phoneHide}`}>
                    Shares
                  </th>
                  <th scope="col" className={styles.num}>
                    Result
                  </th>
                </tr>
              </thead>
              <tbody>
                {trades.slice(0, shown).map((t) => (
                  <tr key={`${t.symbol}-${t.buyTime}`}>
                    <td>
                      <Link href={`/positions/${encodeURIComponent(t.symbol)}`}>
                        {tick(t.symbol)}
                      </Link>
                      {intraday && <span className={styles.under}>{shortDay(t.day)}</span>}
                    </td>
                    <td>
                      {intraday ? clock(t.buyTime) : shortDay(t.buyDay)}
                      <span className={styles.under}>{usd(t.buyPrice)}</span>
                    </td>
                    <td>
                      {intraday ? clock(t.sellTime) : shortDay(t.sellDay)}{' '}
                      <span className={`${styles.muted} ${styles.price}`}>{usd(t.sellPrice)}</span>
                      <span className={styles.under}>
                        {intraday ? `${t.minutes} min` : `${t.days} day${t.days === 1 ? '' : 's'}`}{' '}
                        · <Reason reason={t.reason} gap={t.gap} />
                      </span>
                    </td>
                    <td className={`${styles.num} ${v2.phoneHide}`}>{qtyText(t.qty)}</td>
                    <td className={`${styles.num} ${tone(t.net)}`}>
                      {pct(t.returnPct)}
                      <span className={styles.under}>
                        {money(t.net, { signed: true })}
                        <span className={v2.phoneHide}> · fees {money(t.fees)}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {trades.length > shown && (
            <button type="button" className={styles.more} onClick={() => setShown((n) => n + PAGE)}>
              Show {Math.min(PAGE, trades.length - shown)} more
            </button>
          )}
        </>
      )}
      {children}
    </Card>
  );
}

const SIGNAL = {
  buy: ['emerald', 'Buys at the next open'],
  full: ['amber', 'Signal, but 3 trades are open'],
  holding: ['blue', 'Signal, already in a trade'],
  cooldown: ['amber', 'Signal, sold too recently'],
  limit: ['amber', 'Signal, bought twice in 5 days'],
};

/** Swing V2A, V2B or V2C: Medium and Higher, each its own portfolio. */
export function SwingV2View({ data, failed, saving, error, saveRun, panel, setPanel }) {
  const [confirmStop, setConfirmStop] = useState(false);
  if (failed)
    return (
      <p className={styles.note}>This strategy could not be loaded just now. Try again shortly.</p>
    );
  if (!data) {
    return (
      <p className={styles.note} role="status">
        Reading 10 years of daily prices and 3 years of hourly prices…
      </p>
    );
  }
  const r = data.report;
  const run = r.settings;
  const keys = Object.keys(r.portfolios);
  return (
    <>
      <StopModal
        open={confirmStop}
        what={`Swing ${r.label}`}
        saving={saving}
        onClose={() => setConfirmStop(false)}
        onConfirm={async () => {
          setConfirmStop(false);
          await saveRun({ action: 'stop' });
        }}
      />
      <PlanSheet
        open={panel === 'guide'}
        closeLabel="Close"
        onClose={() => setPanel(null)}
        title={`How Swing ${r.label} works`}
        wide
      >
        <SwingV2Guide report={r} />
      </PlanSheet>
      <PlanSheet
        open={panel === 'signals'}
        closeLabel="Close"
        panelClassName={styles.sheetBoth}
        onClose={() => setPanel(null)}
        title={`Signals at the ${shortDay(r.asOf)} close`}
        wide
      >
        <div className={styles.watchGrid}>
          {keys.map((k) => (
            <section key={k}>
              <h3 className={styles.watchTitle}>
                <span className={`${styles.dot} ${styles[`dot_${k}`]}`} aria-hidden="true" />
                {r.portfolios[k].label} risk
              </h3>
              <SignalList portfolio={r.portfolios[k]} />
            </section>
          ))}
        </div>
      </PlanSheet>

      <RunControls
        run={run}
        perList
        title={`Start Swing ${r.label}: ${r.name.toLowerCase()}`}
        lead={`${r.description}. It buys on the same signal as V1, at the next day's open, and runs both lists as separate portfolios with their own money. It runs beside V1 and the other versions without touching them.`}
        saving={saving}
        error={error}
        saveRun={saveRun}
        onStop={() => setConfirmStop(true)}
      />
      {r.failed?.length > 0 && (
        <p className={`${v2.banner} ${v2.bannerBad}`}>
          Prices could not be read for {r.failed.map(tick).join(', ')}. They are left out until they
          come back.
        </p>
      )}

      <div className={styles.grid}>
        {keys.map((k) => {
          const p = r.portfolios[k];
          const e = r.estimates?.[r.key]?.[k];
          return (
            <Card
              key={k}
              title={`${p.label} risk`}
              subtitle={p.description}
              className={styles[`accent_${k}`]}
            >
              {p.summary ? (
                <PortfolioStats sum={p.summary} />
              ) : (
                <p className={styles.note}>Starts recording when you press Start now.</p>
              )}
              {p.pending.length > 0 && (
                <p className={v2.pending}>
                  {run.paused ? 'Signals (buys paused):' : 'Buys at the next open:'}
                  {p.pending.map((x) => (
                    <Badge key={x.symbol} tone="emerald">
                      {tick(x.symbol)}
                    </Badge>
                  ))}
                </p>
              )}
              {e && (
                <p className={styles.estimate}>
                  Backtest since {longDay(e.since)}: {pct(e.all.perYearPct)} a year, right{' '}
                  {pct(e.all.rightPct, { signed: false, digits: 0 })} of {e.all.trades} trades,
                  deepest fall {pct(e.all.worstDropPct)}.
                  {e.hourly && (
                    <>
                      {' '}
                      Since {longDay(e.hourlySince)} (hourly prices): {pct(e.hourly.perYearPct)} a
                      year, right {pct(e.hourly.rightPct, { signed: false, digits: 0 })}.
                    </>
                  )}
                </p>
              )}
            </Card>
          );
        })}
      </div>

      {run.start && (
        <div className={styles.grid}>
          {keys.map((k) => (
            <Trades
              key={k}
              title={`${r.portfolios[k].label} risk: trades`}
              className={styles[`accent_${k}`]}
              open={r.portfolios[k].open}
              trades={r.portfolios[k].trades}
            />
          ))}
        </div>
      )}
    </>
  );
}

function SignalList({ portfolio }) {
  if (portfolio.signals.length === 0) {
    return (
      <p className={styles.note}>
        No stock on this list has a buy signal at this close (above its 200-day average with a 2-day
        RSI under 10).
      </p>
    );
  }
  return (
    <table className={`${styles.table} ${styles.watchTable} tabular-nums`}>
      <thead>
        <tr>
          <th scope="col">Stock</th>
          <th scope="col" className={styles.num}>
            RSI
          </th>
          <th scope="col">Next</th>
        </tr>
      </thead>
      <tbody>
        {portfolio.signals.map((s) => {
          const [t, text] = SIGNAL[s.state] || ['neutral', s.state];
          return (
            <tr key={s.symbol}>
              <td>
                <Link href={`/positions/${encodeURIComponent(s.symbol)}`}>{tick(s.symbol)}</Link>
                <span className={styles.under}>{usd(s.price)}</span>
              </td>
              <td className={styles.num}>{s.rsi.toFixed(1)}</td>
              <td>
                <Badge tone={t} className={styles.stateBadge}>
                  {text}
                </Badge>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function SwingV2Guide({ report }) {
  const v = report.version;
  const rules = report.rules;
  return (
    <div className={guideStyles.guide}>
      <p className={guideStyles.lead}>
        {report.description}. The app does all of it on its own. Medium and Higher are two separate
        portfolios, each with its own money; V1, V2A, V2B and V2C never share money or trades, and
        the same stock can be held by several at once.
      </p>
      <section>
        <h4>
          <span className={`${guideStyles.mark} ${guideStyles.emerald}`} aria-hidden="true" />
          When to buy (the same signal as V1)
        </h4>
        <ol>
          <li>
            At the close, a stock is above its {rules.trendDays}-day average and its 2-day RSI is
            under {rules.rsiBuyBelow}: a sharp dip in an uptrend. The most oversold go first.
          </li>
          <li>
            <strong>It buys at the next day&apos;s open</strong>, not at that close: the signal is
            only known once the close is in. (V1 records its buy at the signal&apos;s close, which
            makes V1 look a little better than anyone could really do.)
          </li>
          <li>
            Each trade risks {rules.riskPct}% of the portfolio down to its {v.stopPct}% stop, which
            is a third of it: at most {rules.slots} trades at once, never more than the cash there
            is. Part shares are allowed.
          </li>
          <li>
            After a sale, a stock waits one full session before it can buy again, and buys at most{' '}
            {rules.maxEntriesPerWindow} times in any {rules.entryWindowDays} trading days.
          </li>
        </ol>
      </section>
      <section>
        <h4>
          <span className={`${guideStyles.mark} ${guideStyles.red}`} aria-hidden="true" />
          When to sell: whichever comes first
        </h4>
        <ol>
          <li>
            <strong>The stop:</strong> {v.stopPct}% under the price paid.
          </li>
          {v.targetPct && (
            <li>
              <strong>The target:</strong> {v.targetPct}% over the price paid.
            </li>
          )}
          {v.trailStartPct && (
            <li>
              <strong>The trailing stop:</strong> once the trade is up {v.trailStartPct}%, the stop
              moves up to {v.trailPct}% under the highest price since the buy. It only ever moves
              up.
            </li>
          )}
          <li>
            <strong>Time:</strong> at the close of the {rules.maxHoldDays}th trading day held (the
            buy day counts as the first; holidays do not).
          </li>
        </ol>
      </section>
      <section>
        <h4>
          <span className={`${guideStyles.mark} ${guideStyles.amber}`} aria-hidden="true" />
          How prices are checked
        </h4>
        <ul>
          <li>
            Stops and targets are checked on hourly prices (about the last 3 years), and on each
            day&apos;s open, high, low and close before that.
          </li>
          <li>
            When one hour (or one day) touches both the stop and the target, the stop is counted:
            the order inside it is unknown, so the worse case is assumed.
          </li>
          <li>A price that opens past a stop or target sells at that open, not at the stop.</li>
          <li>
            Each trade pays {(rules.costEachWay * 100).toFixed(2)}% each way for the spread and
            slippage. Unused cash earns {(rules.cashRate * 100).toFixed(1)}% a year, as in V1.
            Dividends are counted.
          </li>
          <li>Pause buys stops new buys only; what is open is still sold by its rules.</li>
        </ul>
      </section>
      <p className={guideStyles.note}>
        A backtest is an estimate, not a promise. Paper trading, no real money. Not financial
        advice.
      </p>
    </div>
  );
}

const WATCH_STATE = {
  forming: ['neutral', 'Opening range forming until 10:00'],
  holding: ['blue', 'In a trade'],
  pending: ['emerald', 'Buys at the next bar'],
  below: null,
  volume: ['amber', 'Above the high, but volume too low'],
  vwap: ['amber', 'Above the high, but under VWAP'],
  cooldown: ['amber', 'Sold under 15 minutes ago'],
  'no-new-high': ['amber', 'Waiting for a new high since its sale'],
  'max-stock': ['neutral', 'Bought twice today already'],
  'max-day': ['neutral', '6 buys today already'],
  full: ['amber', 'Signal, but 3 trades are open'],
  late: ['neutral', 'Too late in the day to buy'],
  stopped: ['red', 'Daily loss limit reached'],
  done: ['neutral', 'Traded today, day over'],
  closed: ['neutral', 'No trade today'],
  waiting: null,
};

/** Intraday V2: one portfolio, with the feed's state and today's stocks. */
export function IntradayV2View({ data, failed, saving, error, saveRun, panel, setPanel }) {
  const [confirmStop, setConfirmStop] = useState(false);
  if (failed)
    return (
      <p className={styles.note}>Intraday V2 could not be loaded just now. Try again shortly.</p>
    );
  if (!data) {
    return (
      <p className={styles.note} role="status">
        Reading 60 days of 5-minute prices…
      </p>
    );
  }
  const r = data.report;
  const run = r.settings;
  const sum = r.summary;
  const est = r.estimate;
  const badge = (w) =>
    WATCH_STATE[w.state] || [
      w.gapPct != null && w.gapPct <= 0.3 ? 'emerald' : 'amber',
      `Needs a 5-min close above ${usd(w.hi)} (${pct(w.gapPct, { digits: 2 })})`,
    ];
  return (
    <>
      <StopModal
        open={confirmStop}
        what="Intraday V2"
        saving={saving}
        onClose={() => setConfirmStop(false)}
        onConfirm={async () => {
          setConfirmStop(false);
          await saveRun({ action: 'stop' });
        }}
      />
      <PlanSheet
        open={panel === 'guide'}
        closeLabel="Close"
        onClose={() => setPanel(null)}
        title="How Intraday V2 works"
        wide
      >
        <IntradayV2Guide report={r} />
      </PlanSheet>
      <PlanSheet
        open={panel === 'watch'}
        closeLabel="Close"
        onClose={() => setPanel(null)}
        title={`Stocks it watches · ${r.asOf ? `${shortDay(r.asOf)}, ${clock(r.asOf)}` : ''}`}
        wide
      >
        <table className={`${styles.table} ${styles.watchTable} tabular-nums`}>
          <thead>
            <tr>
              <th scope="col">Stock</th>
              <th scope="col" className={styles.num}>
                VWAP
              </th>
              <th scope="col">Now</th>
            </tr>
          </thead>
          <tbody>
            {r.watch.map((w) => {
              const [t, text] = badge(w);
              return (
                <tr key={w.symbol}>
                  <td>
                    <Link href={`/positions/${encodeURIComponent(w.symbol)}`}>{w.symbol}</Link>
                    <span className={styles.under}>{usd(w.price)}</span>
                  </td>
                  <td className={styles.num}>
                    {usd(w.vwap)}
                    {w.volRatio > 0 && (
                      <span className={styles.under}>vol ×{factor(w.volRatio)}</span>
                    )}
                  </td>
                  <td>
                    <Badge tone={t} className={styles.stateBadge}>
                      {text}
                    </Badge>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </PlanSheet>

      <RunControls
        run={run}
        title="Start Intraday V2: breakout with VWAP and volume"
        lead="The opening-range breakout of V1, bought only when volume and VWAP confirm it, at the next 5-minute bar's open, with a 1% stop, a 2% target, a trailing stop and a 2% daily loss limit. Everything is sold by the close. It runs beside V1 with its own money."
        saving={saving}
        error={error}
        saveRun={saveRun}
        onStop={() => setConfirmStop(true)}
      />
      {!r.feed.ok && (
        <p className={`${v2.banner} ${v2.bannerBad}`}>
          Prices are late or missing for {[...r.feed.missing, ...r.feed.stale].join(', ')}. No buys
          are made on them until fresh prices come.
        </p>
      )}
      {r.stoppedToday && (
        <p className={`${v2.banner} ${v2.bannerBad}`}>
          Today&apos;s loss reached the 2% limit: what was open was sold, and nothing more buys
          today.
        </p>
      )}

      <div className={run.start ? styles.grid : undefined}>
        <Card title="Intraday V2" subtitle={r.description} className={styles.accent_intraday}>
          {sum ? (
            <PortfolioStats sum={sum} />
          ) : (
            <p className={styles.note}>Starts recording when you press Start now.</p>
          )}
          <p className={styles.estimate}>
            Last {est.days} trading days (since {longDay(est.since)}):{' '}
            {pct(est.returnPct, { digits: 2 })} in all, {pct(est.perMonthPct, { digits: 2 })} a
            month, right {pct(est.rightPct, { signed: false, digits: 0 })} of {est.trades} trades,
            deepest fall {pct(est.worstDropPct)}. Yahoo keeps 60 days of 5-minute prices, so this is
            a short test.
          </p>
        </Card>
        {run.start && (
          <Trades
            title="Intraday V2: trades"
            className={styles.accent_intraday}
            open={r.open}
            trades={r.trades}
            intraday
          >
            {r.days.length > 0 && (
              <>
                <h3 className={styles.subhead}>By day</h3>
                <ul className={`${v2.days} tabular-nums`}>
                  {r.days.slice(0, 20).map((d) => (
                    <li key={d.day}>
                      <span className={styles.muted}>{shortDay(d.day)}</span>
                      <span className={tone(d.returnPct)}>{pct(d.returnPct, { digits: 2 })}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Trades>
        )}
      </div>
    </>
  );
}

function IntradayV2Guide({ report }) {
  const rules = report.rules;
  return (
    <div className={guideStyles.guide}>
      <p className={guideStyles.lead}>
        The app does all of it on its own, every 5 minutes while the New York market is open, on the
        same 8 stocks and ETFs as V1: {report.symbols.join(', ')}. V1 and V2 never share money or
        trades.
      </p>
      <section>
        <h4>
          <span className={`${guideStyles.mark} ${guideStyles.emerald}`} aria-hidden="true" />
          When to buy: all of these at a completed 5-minute close
        </h4>
        <ol>
          <li>The close is above the opening range&apos;s high (9:30 to 10:00).</li>
          <li>
            That bar&apos;s volume is above the average of the {rules.volumeBars} bars before it.
          </li>
          <li>The close is above the day&apos;s VWAP (the average price paid today, by volume).</li>
          <li>
            Fewer than {rules.maxOpen} trades are open, fewer than {rules.maxEntriesPerDay} buys
            today and fewer than {rules.maxEntriesPerSymbol} of this stock.
          </li>
        </ol>
        <p>
          It buys at the <strong>next bar&apos;s open</strong>, a third of the money each. After a
          sale, the stock waits {rules.cooldownMinutes} minutes and must make a new high since that
          sale before it can buy again.
        </p>
      </section>
      <section>
        <h4>
          <span className={`${guideStyles.mark} ${guideStyles.red}`} aria-hidden="true" />
          When to sell: whichever comes first
        </h4>
        <ol>
          <li>
            <strong>The stop:</strong> {rules.stopPct}% under the price paid.
          </li>
          <li>
            <strong>The target:</strong> {rules.targetPct}% over it.
          </li>
          <li>
            <strong>The trailing stop:</strong> once up {rules.trailStartPct}%, the stop follows{' '}
            {rules.trailPct}% under the highest price, only ever up.
          </li>
          <li>
            <strong>The close:</strong> at the day&apos;s last bar. Nothing is held overnight.
          </li>
          <li>
            <strong>The loss limit:</strong> once the day&apos;s realised loss reaches{' '}
            {rules.maxDailyLossPct}% of the amount, what is open sells at the next bar and nothing
            more buys that day.
          </li>
        </ol>
      </section>
      <section>
        <h4>
          <span className={`${guideStyles.mark} ${guideStyles.amber}`} aria-hidden="true" />
          How prices are checked
        </h4>
        <ul>
          <li>Only completed 5-minute bars count; the one still forming never does.</li>
          <li>
            When one bar touches both the stop and the target, the stop is counted (the worse case).
          </li>
          <li>A bar that opens past a stop sells at that open.</li>
          <li>
            Each trade pays {(rules.costEachWay * 100).toFixed(2)}% each way: V1&apos;s spread and a
            little slippage.
          </li>
          <li>
            Finished days are saved, so the record stays after Yahoo&apos;s 60 days of 5-minute
            prices move on.
          </li>
        </ul>
      </section>
      <p className={guideStyles.note}>Paper trading, no real money. Not financial advice.</p>
    </div>
  );
}

const COLUMNS = [
  ['returnPct', 'Return', (n) => pct(n, { digits: 2 }), true],
  ['rightPct', 'Right', (n) => pct(n, { signed: false, digits: 0 }), true],
  ['avgTradePct', 'Avg trade', (n) => pct(n, { digits: 2 }), true],
  ['worstDropPct', 'Deepest fall', (n) => pct(n), true],
  ['trades', 'Trades', (n) => n ?? '—', false],
  ['profitFactor', 'Profit factor', factor, true],
];

/** Every version side by side: paper results since each start, and the backtests. */
export function CompareView({ kind }) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(`/api/swing/compare?kind=${kind}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error())))
      .then((json) => {
        if (alive) setData(json);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [kind]);
  if (failed) return <p className={styles.note}>The comparison could not be loaded just now.</p>;
  if (!data || data.kind !== kind) {
    return (
      <p className={styles.note} role="status">
        Working out every version…
      </p>
    );
  }
  const rows = data.rows;
  const holdLabel = kind === 'intraday' ? 'Avg hold (min)' : 'Avg hold (days)';
  const groups =
    kind === 'swing'
      ? ['medium', 'higher'].map((p) => [
          rows.find((r) => r.portfolio === p)?.portfolioLabel,
          rows.filter((r) => r.portfolio === p),
        ])
      : [[null, rows]];
  const rateKey = kind === 'intraday' ? 'perMonthPct' : 'perYearPct';
  const rateLabel = kind === 'intraday' ? 'A month' : 'A year';

  const table = (part, title, note) => {
    const best = (list, key) => {
      const values = list.map((r) => r[part]?.[key]).filter((v) => v != null);
      if (values.length < 2) return null;
      return key === 'worstDropPct' ? Math.max(...values) : Math.max(...values);
    };
    const cols =
      part === 'estimate' ? [[rateKey, rateLabel, (n) => pct(n), true], ...COLUMNS] : COLUMNS;
    return (
      <Card title={title}>
        <p className={styles.lead}>{note}</p>
        <div className={`${styles.tableWrap} ${v2.compareWide}`}>
          <table className={`${styles.table} ${v2.compareTable} tabular-nums`}>
            <thead>
              <tr>
                <th scope="col">Strategy</th>
                {cols.map(([key, label]) => (
                  <th key={key} scope="col" className={styles.num}>
                    {label}
                  </th>
                ))}
                <th scope="col" className={styles.num}>
                  {holdLabel}
                </th>
              </tr>
            </thead>
            <tbody>
              {groups.map(([label, list]) => (
                <GroupRows key={label || 'all'} label={label} span={cols.length + 2}>
                  {list.map((r) => (
                    <tr key={r.key}>
                      <td>
                        {r.name}
                        <span className={styles.under}>
                          {part === 'paper'
                            ? r.since
                              ? `since ${startedAt(r.since)}`
                              : 'not started'
                            : r.estimate?.since
                              ? `since ${longDay(r.estimate.since)}`
                              : ''}
                        </span>
                      </td>
                      {cols.map(([key, , fmt, mark]) => {
                        const value = r[part]?.[key];
                        const top = mark && value != null && value === best(list, key);
                        return (
                          <td key={key} className={`${styles.num} ${top ? v2.best : ''}`}>
                            {r[part] ? fmt(value) : '—'}
                          </td>
                        );
                      })}
                      <td className={styles.num}>
                        {r[part]?.avgHold != null ? r[part].avgHold.toFixed(1) : '—'}
                      </td>
                    </tr>
                  ))}
                </GroupRows>
              ))}
            </tbody>
          </table>
        </div>
        <div className={v2.compareCards}>
          {rows.map((r) => (
            <div key={r.key} className={v2.compareCard}>
              <h4>
                {r.name}
                {kind === 'swing' && <span className={styles.muted}> · {r.portfolioLabel}</span>}
              </h4>
              {r[part] ? (
                <dl className="tabular-nums">
                  {cols.map(([key, label, fmt]) => (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd>{fmt(r[part][key])}</dd>
                    </div>
                  ))}
                  <div>
                    <dt>{holdLabel}</dt>
                    <dd>{r[part].avgHold != null ? r[part].avgHold.toFixed(1) : '—'}</dd>
                  </div>
                </dl>
              ) : (
                <p className={styles.note}>Not started.</p>
              )}
            </div>
          ))}
        </div>
      </Card>
    );
  };

  return (
    <>
      {table(
        'paper',
        'Paper trading since each start',
        'Each row is one portfolio with its own money, from the moment it was started; they are never added together. Green marks the best of each group. Judge them over months, not days.',
      )}
      {table(
        'estimate',
        kind === 'swing' ? 'Backtest: 10 years of prices' : 'Backtest: the last 60 trading days',
        kind === 'swing'
          ? "V1 buys at the signal's own close; V2 buys at the next day's open, pays 0.05% each way and counts the stop first when a bar touches both. That makes the comparison a little hard on V2."
          : "V1 buys at the breakout bar's close and pays 0.03% each way; V2 buys at the next bar's open and pays 0.05%. 60 days is a short test.",
      )}
    </>
  );
}

function GroupRows({ label, span, children }) {
  return (
    <>
      {label && (
        <tr className={v2.groupRow}>
          <th scope="rowgroup" colSpan={span}>
            {label}
          </th>
        </tr>
      )}
      {children}
    </>
  );
}
