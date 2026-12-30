'use client';

import { ChevronRight, ListChecks } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Modal } from '@/components/common/Modal';
import { PillSwitch } from '@/components/common/PillSwitch';
import { PlanSheet } from '@/components/calculator/PlanSheet';
import { Loading } from './Loading';
import guideStyles from './SwingRulesGuide.module.css';
import styles from './SwingView.module.css';

const PAGE = 10;
const AMOUNTS = [1000, 2000, 5000, 10000];

const money = (n, { signed = false } = {}) => {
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
const usd = (n) => (n == null ? '—' : `$${n.toFixed(2)}`);
const longDay = (iso) =>
  iso
    ? new Date(`${iso}T12:00:00`).toLocaleDateString('en-CA', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '—';
// When intraday started: the moment Start was pressed, in New York time (an older start is a day)
const startedAt = (start) =>
  /^\d{4}-\d{2}-\d{2}$/.test(start)
    ? longDay(start)
    : `${new Date(start).toLocaleDateString('en-CA', {
        timeZone: 'America/New_York',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })}, ${clock(start)}`;
const shortDay = (iso) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
// A bar's end in New York time, e.g. 10:35 AM
const clock = (iso) =>
  iso
    ? new Date(iso).toLocaleTimeString('en-US', {
        timeZone: 'America/New_York',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '—';

const ORDER = { holding: 0, done: 1, full: 2, waiting: 3, forming: 4, none: 5, 'no-range': 6 };

/** A stock's state today, in words and as a badge colour. */
function todayState(w) {
  switch (w.state) {
    case 'forming':
      return ['neutral', 'Opening range forming until 10:00'];
    case 'no-range':
      return ['neutral', 'No trade today: a 9:30–10:00 price is missing'];
    case 'holding':
      return ['blue', `In a trade, ${pct(w.returnPct)}`];
    case 'done':
      return [w.returnPct > 0 ? 'emerald' : 'red', `Traded today: ${pct(w.returnPct)}`];
    case 'full':
      return ['amber', 'Broke out, but 3 trades were open'];
    case 'waiting':
      return [
        w.gapPct <= 0.3 ? 'emerald' : 'amber',
        `Buys on a 5-min close above ${usd(w.hi)} (${pct(w.gapPct, { digits: 2 })})`,
      ];
    default:
      return ['neutral', 'No breakout today'];
  }
}

/** Intraday paper trading: the opening-range breakout, measured against its 60-day estimate. */
export function IntradayView({ data, failed, settings, saving, error, save, panel, setPanel }) {
  // The page header's buttons open these panels, as on the swing tab
  const watching = panel === 'watch';
  const guide = panel === 'guide';
  const setWatching = (open) => setPanel(open ? 'watch' : null);
  const setGuide = (open) => setPanel(open ? 'guide' : null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [shown, setShown] = useState(PAGE);

  if (failed) {
    return (
      <p className={styles.note}>
        The intraday prices could not be loaded just now. Try again shortly.
      </p>
    );
  }
  if (!data) {
    return <Loading text="Reading 60 days of 5-minute prices…" />;
  }

  const r = data.report;
  const started = Boolean(settings.intradayStart);
  const sum = r.summary;
  const est = r.estimate;
  const amount = settings.intradayAmount;
  const part = amount / r.slots;
  const expectedPct =
    sum && est?.perMonthPct != null
      ? ((1 + est.perMonthPct / 100) ** (sum.days / 21) - 1) * 100
      : null;
  const rows = [...r.watch].sort(
    (a, b) => ORDER[a.state] - ORDER[b.state] || (a.gapPct ?? 0) - (b.gapPct ?? 0),
  );
  const near = r.watch.filter((w) => w.state === 'waiting' && w.gapPct <= 0.3).length;
  const held = r.watch.filter((w) => w.state === 'holding').length;
  const summaryLine =
    [held ? `${held} in a trade` : null, near ? `${near} within 0.3% of a buy` : null]
      .filter(Boolean)
      .join(' · ') || 'None close to a buy';

  return (
    <>
      {!started ? (
        <Card
          title="Start intraday paper trading"
          actions={
            <Button
              variant="primary"
              onClick={() => save({ action: 'start-intraday' })}
              disabled={saving}
            >
              Start
            </Button>
          }
        >
          <p className={styles.lead}>
            From now, every buy and sell the rule gives during market hours is recorded as a pretend
            trade, and every trade is sold by the close. Run it beside the swing lists for a month,
            then compare the two.
          </p>
          <div className={styles.controls}>
            <span className={styles.controlLabel}>Pretend amount</span>
            <PillSwitch
              label="Pretend amount for intraday"
              value={amount}
              options={AMOUNTS.map((a) => [a, money(a)])}
              onChange={(intradayAmount) => save({ intradayAmount })}
              disabled={saving}
            />
          </div>
          {error && <p className={styles.error}>{error}</p>}
        </Card>
      ) : (
        <div className={styles.controls}>
          <span className={styles.since}>
            Since {startedAt(settings.intradayStart)} · prices to {shortDay(r.asOf.slice(0, 10))},{' '}
            {clock(r.asOf)} New York time
          </span>
          <PillSwitch
            label="Pretend amount for intraday"
            value={amount}
            options={AMOUNTS.map((a) => [a, money(a)])}
            onChange={(intradayAmount) => save({ intradayAmount })}
            disabled={saving}
          />
          <PillSwitch
            label="Intraday alerts"
            value={settings.intradayAlerts}
            options={[
              [true, 'Alerts on'],
              [false, 'Alerts off'],
            ]}
            onChange={(intradayAlerts) => save({ intradayAlerts })}
            disabled={saving}
          />
          <Button size="sm" onClick={() => setConfirmStop(true)} disabled={saving}>
            Stop intraday
          </Button>
          {error && <p className={styles.error}>{error}</p>}
        </div>
      )}

      <div className={started ? styles.grid : undefined}>
        <Card title="Intraday" subtitle={r.description} className={styles.accent_intraday}>
          {started && sum ? (
            <>
              <div className={styles.result}>
                <span className={`${styles.big} ${tone(sum.returnPct)} tabular-nums`}>
                  {money((amount * sum.returnPct) / 100, { signed: true })}
                </span>
                <span className={`${tone(sum.returnPct)} tabular-nums`}>
                  {pct(sum.returnPct, { digits: 2 })} on {money(amount)}
                </span>
              </div>
              <dl className={`${styles.stats} tabular-nums`}>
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
                    {pct(sum.avgWinPct, { digits: 2 })} / {pct(sum.avgLossPct, { digits: 2 })}
                  </dd>
                </div>
                <div>
                  <dt>Deepest fall</dt>
                  <dd>{pct(sum.worstDropPct)}</dd>
                </div>
                <div>
                  <dt>Estimate for this time</dt>
                  <dd>{pct(expectedPct, { digits: 2 })}</dd>
                </div>
                <div>
                  <dt>Holding SPY instead</dt>
                  <dd className={tone(r.holdPct)}>{pct(r.holdPct, { digits: 2 })}</dd>
                </div>
              </dl>
            </>
          ) : (
            <p className={styles.note}>Starts recording when you press Start.</p>
          )}
          <p className={styles.estimate}>
            60-day estimate (since {longDay(r.since)}): {pct(est.perMonthPct, { digits: 2 })} a
            month, right {pct(est.rightPct, { signed: false, digits: 0 })} of {est.trades} trades,
            deepest fall {pct(est.worstDropPct)}. Spread counted at{' '}
            {(r.rules.costEachWay * 100).toFixed(2)}% each way. Only 60 days of 5-minute prices are
            free, so this estimate is much less sure than the swing lists&apos; 10 years.
          </p>
          <button
            type="button"
            className={`${styles.watchButton} ${styles.watch_intraday} ${near ? styles.watchNear : ''}`}
            onClick={() => setWatching(true)}
          >
            <ListChecks size={16} aria-hidden="true" className={styles.watchIcon} />
            <span className={styles.watchText}>
              <strong>Stocks it watches ({r.watch.length})</strong>
              <span className={styles.muted}>{summaryLine}</span>
            </span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </Card>

        {started &&
          (r.open.length === 0 && r.trades.length === 0 ? (
            <Card title="Intraday: trades" compact className={styles.accent_intraday}>
              <p className={styles.note}>
                No trades yet. Each paper buy and sell shows here within minutes, from 10 AM New
                York time.
              </p>
            </Card>
          ) : (
            <Card title="Intraday: trades" className={styles.accent_intraday}>
              <h3 className={styles.subhead}>Open now ({r.open.length})</h3>
              {r.open.length === 0 ? (
                <p className={styles.note}>None open.</p>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={`${styles.table} tabular-nums`}>
                    <thead>
                      <tr>
                        <th scope="col">Stock</th>
                        <th scope="col">Bought</th>
                        <th scope="col" className={styles.num}>
                          Now
                        </th>
                        <th scope="col" className={styles.num}>
                          Change
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.open.map((t) => (
                        <tr key={t.symbol}>
                          <td>
                            <Link href={`/positions/${encodeURIComponent(t.symbol)}`}>
                              {t.symbol}
                            </Link>
                            <span className={styles.under}>stop {usd(t.stop)}</span>
                          </td>
                          <td>
                            {clock(t.buyTime)}{' '}
                            <span className={`${styles.muted} ${styles.price}`}>
                              {usd(t.buyPrice)}
                            </span>
                          </td>
                          <td className={styles.num}>{usd(t.price)}</td>
                          <td className={`${styles.num} ${tone(t.returnPct)}`}>
                            {pct(t.returnPct, { digits: 2 })}
                            <span className={styles.under}>
                              {money((part * t.returnPct) / 100, { signed: true })}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <h3 className={styles.subhead}>Closed ({r.trades.length})</h3>
              {r.trades.length === 0 ? (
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
                          <th scope="col" className={styles.num}>
                            Result
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {r.trades.slice(0, shown).map((t) => (
                          <tr key={`${t.symbol}-${t.buyTime}`}>
                            <td>
                              <Link href={`/positions/${encodeURIComponent(t.symbol)}`}>
                                {t.symbol}
                              </Link>
                              <span className={styles.under}>{shortDay(t.day)}</span>
                            </td>
                            <td>
                              {clock(t.buyTime)}{' '}
                              <span className={`${styles.muted} ${styles.price}`}>
                                {usd(t.buyPrice)}
                              </span>
                            </td>
                            <td>
                              {clock(t.sellTime)}{' '}
                              <span className={`${styles.muted} ${styles.price}`}>
                                {usd(t.sellPrice)}
                              </span>
                              <span className={styles.under}>
                                <span
                                  className={t.reason === 'stop' ? styles.timeUp : styles.bounced}
                                >
                                  {t.reason === 'stop' ? 'stop' : 'at the close'}
                                </span>
                              </span>
                            </td>
                            <td className={`${styles.num} ${tone(t.returnPct)}`}>
                              {pct(t.returnPct, { digits: 2 })}
                              <span className={styles.under}>
                                {money((part * t.returnPct) / 100, { signed: true })}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {r.trades.length > shown && (
                    <button
                      type="button"
                      className={styles.more}
                      onClick={() => setShown((n) => n + PAGE)}
                    >
                      Show {Math.min(PAGE, r.trades.length - shown)} more
                    </button>
                  )}
                </>
              )}

              {r.months.length > 0 && (
                <>
                  <h3 className={styles.subhead}>By month</h3>
                  <ul className={`${styles.months} tabular-nums`}>
                    {r.months.map((m) => (
                      <li key={m.month}>
                        <span className={styles.muted}>
                          {new Date(`${m.month}-15T12:00:00`).toLocaleDateString('en-CA', {
                            month: 'short',
                            year: 'numeric',
                          })}
                        </span>
                        <span className={tone(m.returnPct)}>{pct(m.returnPct, { digits: 2 })}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>
          ))}
      </div>

      <PlanSheet
        open={watching}
        onClose={() => setWatching(false)}
        closeLabel="Close"
        title={
          r.asOf
            ? `Intraday: stocks it watches · ${shortDay(r.asOf.slice(0, 10))}, ${clock(r.asOf)}`
            : 'Intraday: stocks it watches'
        }
        wide
      >
        <div className={styles.watch}>
          <table className={`${styles.table} ${styles.watchTable} tabular-nums`}>
            <thead>
              <tr>
                <th scope="col">Stock</th>
                <th scope="col" className={styles.num}>
                  Range
                </th>
                <th scope="col">Today</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => {
                const [badge, text] = todayState(w);
                return (
                  <tr key={w.symbol}>
                    <td>
                      <Link href={`/positions/${encodeURIComponent(w.symbol)}`}>{w.symbol}</Link>
                      <span className={styles.under}>{usd(w.price)}</span>
                    </td>
                    <td className={styles.num}>
                      {w.hi ? usd(w.hi) : '—'}
                      <span className={styles.under}>{w.lo ? usd(w.lo) : ''}</span>
                    </td>
                    <td>
                      <Badge tone={badge} className={styles.stateBadge}>
                        {text}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className={styles.note}>
            Range: the high and low of the first 30 minutes. Prices in US dollars.
          </p>
        </div>
      </PlanSheet>

      <PlanSheet
        open={guide}
        onClose={() => setGuide(false)}
        closeLabel="Close"
        title="How intraday works"
        wide
      >
        <IntradayGuide report={r} amount={amount} />
      </PlanSheet>

      <Modal
        open={confirmStop}
        onClose={() => setConfirmStop(false)}
        title="Stop intraday paper trading?"
      >
        <div className={styles.confirm}>
          <p>
            Intraday stops, and its paper trades since {startedAt(settings.intradayStart)} are
            cleared. The swing lists keep going.
          </p>
          <div className={styles.confirmActions}>
            <Button onClick={() => setConfirmStop(false)}>Keep going</Button>
            <Button
              variant="danger"
              disabled={saving}
              onClick={async () => {
                setConfirmStop(false);
                await save({ action: 'stop-intraday' });
              }}
            >
              Stop and clear
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

/** The intraday rule in plain words. */
export function IntradayGuide({ report, amount }) {
  const part = Math.round(amount / report.slots).toLocaleString('en-CA');
  const est = report.estimate;
  return (
    <div className={guideStyles.guide}>
      <p className={guideStyles.lead}>
        The app does all of this on its own, every 5 minutes while the New York market is open.
        Every trade is sold the same day.
      </p>
      <section>
        <h4>
          <span className={`${guideStyles.mark} ${guideStyles.blue}`} aria-hidden="true" />
          The money
        </h4>
        <ul>
          <li>
            A pretend ${amount.toLocaleString('en-CA')}, split into{' '}
            <strong>
              {report.slots} parts of about ${part}
            </strong>
            , so at most {report.slots} trades at once.
          </li>
          <li>Nothing is held overnight: all of it is cash again at every close.</li>
        </ul>
      </section>
      <section>
        <h4>
          <span className={`${guideStyles.mark} ${guideStyles.emerald}`} aria-hidden="true" />
          When to buy
        </h4>
        <ol>
          <li>
            <strong>The opening range.</strong> The highest and lowest price of each stock in the
            first 30 minutes (9:30 to 10:00 AM New York time). If any of those six 5-minute bars is
            missing, the stock is not traded that day.
          </li>
          <li>
            <strong>The breakout.</strong> After 10:00, the first 5-minute close above that high
            buys. Each stock trades at most once a day. If 3 trades are already open, it is skipped.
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
            <strong>The stop.</strong> If the price falls back to the opening range&apos;s low, it
            is sold there, which keeps a loss small. A bar that opens below the low sells at that
            open.
          </li>
          <li>
            <strong>The close.</strong> Otherwise it is sold at the close of the day&apos;s last
            regular bar: 3:55 to 4:00 PM, or 12:55 to 1:00 PM on a half day. Each day&apos;s hours
            come from the market data, and a day with no known hours is not traded.
          </li>
        </ol>
      </section>
      <section>
        <h4>
          <span className={`${guideStyles.mark} ${guideStyles.purple}`} aria-hidden="true" />
          The stocks it watches
        </h4>
        <p>
          {report.symbols.join(', ')}. The most traded US ETFs and stocks, where the gap between
          buying and selling prices is smallest, which matters most when trades are this short.
        </p>
      </section>
      <section>
        <h4>
          <span className={`${guideStyles.mark} ${guideStyles.amber}`} aria-hidden="true" />
          What the last 60 days say
        </h4>
        <p>
          {est.trades} trades, {pct(est.rightPct, { signed: false, digits: 0 })} right, average win{' '}
          {pct(est.avgWinPct, { digits: 2 })} and loss {pct(est.avgLossPct, { digits: 2 })}: about{' '}
          {pct(est.perMonthPct, { digits: 2 })} a month after the spread. That is close to nothing,
          on only 60 days. Of the rules tested, this was the only one that made money: buying sharp
          dips during the day lost about 20%, and buying at the open to sell at the close lost about
          10%.
        </p>
      </section>
      <section>
        <h4>
          <span className={`${guideStyles.mark} ${guideStyles.neutral}`} aria-hidden="true" />
          Before real money
        </h4>
        <ul>
          <li>Most people who day trade lose money; large studies found well over 9 in 10 do.</li>
          <li>
            Real trades must be placed within minutes of each signal, during the day, and US stocks
            need a USD account to avoid a currency fee on each trade.
          </li>
          <li>Frequent trading in a TFSA can be taxed as business income.</li>
        </ul>
      </section>
      <p className={guideStyles.note}>
        Past results are no promise. These are pretend trades from a rule, not financial advice.
      </p>
    </div>
  );
}
