'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { PillSwitch } from '@/components/common/PillSwitch';
import styles from './SwingView.module.css';

const AMOUNTS = [1000, 2000, 5000, 10000];
const PAGE = 10;
const TRADING_DAYS = 252;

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
const ticker = (s) => s.replace(/\.TO$/, '');
const day = (iso) =>
  iso
    ? new Date(`${iso}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })
    : '—';
const longDay = (iso) =>
  iso
    ? new Date(`${iso}T12:00:00`).toLocaleDateString('en-CA', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '—';

/** Trading days from one day to another, about (weekdays). */
function tradingDaysBetween(from, to) {
  if (!from || !to) return 0;
  let n = 0;
  for (
    let d = new Date(`${from}T12:00:00`);
    d <= new Date(`${to}T12:00:00`);
    d.setDate(d.getDate() + 1)
  ) {
    if (d.getDay() !== 0 && d.getDay() !== 6) n += 1;
  }
  return Math.max(0, n - 1);
}

/** Paper trading by swing rules (private to the admin): two lists, measured against the estimate. */
export function SwingView() {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const load = () =>
    fetch('/api/swing')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error())))
      .then((json) => {
        setData(json);
        setFailed(false);
      })
      .catch(() => setFailed(true));

  useEffect(() => {
    load();
  }, []);

  const save = async (body) => {
    setSaving(true);
    setError(null);
    const res = await fetch('/api/swing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    const json = res ? await res.json().catch(() => null) : null;
    if (!res?.ok) setError(json?.error || 'Could not save.');
    else await load();
    setSaving(false);
  };

  const header = (
    <PageHeader
      title="Swing signals"
      subtitle="Paper trading by rules: pretend trades, no real money. Not financial advice."
    />
  );

  if (failed) {
    return (
      <div className={styles.page}>
        {header}
        <p className={styles.note}>The signals could not be loaded just now. Try again shortly.</p>
      </div>
    );
  }
  if (!data) {
    return (
      <div className={styles.page}>
        {header}
        <p className={styles.note} role="status">
          Reading 10 years of prices for both lists…
        </p>
      </div>
    );
  }

  const { settings, estimates, strategies, holdPct, rules } = data;
  const started = Boolean(settings.start);
  const keys = Object.keys(strategies);
  const asOf = strategies[keys[0]]?.asOf;
  const elapsed = tradingDaysBetween(settings.start, asOf);

  return (
    <div className={styles.page}>
      {header}

      {!started ? (
        <Card title="Start paper trading">
          <p className={styles.lead}>
            From today, every buy and sell the rules give is recorded as a pretend trade at the
            day&apos;s closing price, for both lists. After 2 to 3 months, compare the real results
            with the 10-year estimate below before using real money.
          </p>
          <div className={styles.controls}>
            <span className={styles.controlLabel}>Pretend amount per list</span>
            <PillSwitch
              label="Pretend amount per list"
              value={settings.amount}
              options={AMOUNTS.map((a) => [a, money(a)])}
              onChange={(amount) => save({ amount })}
              disabled={saving}
            />
          </div>
          <Button variant="primary" onClick={() => save({ action: 'start' })} disabled={saving}>
            Start today
          </Button>
          {error && <p className={styles.error}>{error}</p>}
        </Card>
      ) : (
        <div className={styles.controls}>
          <span className={styles.since}>
            Since {longDay(settings.start)} · prices to {longDay(asOf)}
          </span>
          <PillSwitch
            label="Pretend amount per list"
            value={settings.amount}
            options={AMOUNTS.map((a) => [a, money(a)])}
            onChange={(amount) => save({ amount })}
            disabled={saving}
          />
          <PillSwitch
            label="Alerts after the close"
            value={settings.alerts}
            options={[
              [true, 'Alerts on'],
              [false, 'Alerts off'],
            ]}
            onChange={(alerts) => save({ alerts })}
            disabled={saving}
          />
          <Button
            size="sm"
            onClick={() => {
              if (window.confirm('Stop paper trading? Its record so far is cleared.')) {
                save({ action: 'stop' });
              }
            }}
            disabled={saving}
          >
            Stop
          </Button>
          {error && <p className={styles.error}>{error}</p>}
        </div>
      )}

      <div className={styles.grid}>
        {keys.map((key) => {
          const s = strategies[key];
          const est = estimates[key];
          const sum = s.summary;
          const expectedPct =
            est?.perYearPct != null
              ? ((1 + est.perYearPct / 100) ** (elapsed / TRADING_DAYS) - 1) * 100
              : null;
          return (
            <Card key={key} title={`${s.label} risk`} subtitle={s.description}>
              {started && sum ? (
                <>
                  <div className={styles.result}>
                    <span className={`${styles.big} ${tone(sum.returnPct)} tabular-nums`}>
                      {money((settings.amount * sum.returnPct) / 100, { signed: true })}
                    </span>
                    <span className={`${tone(sum.returnPct)} tabular-nums`}>
                      {pct(sum.returnPct, { digits: 2 })} on {money(settings.amount)}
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
                        {pct(sum.avgWinPct)} / {pct(sum.avgLossPct)}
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
                      <dt>Holding XEQT instead</dt>
                      <dd className={tone(holdPct)}>{pct(holdPct, { digits: 2 })}</dd>
                    </div>
                  </dl>
                </>
              ) : (
                <p className={styles.note}>Starts recording when you press Start today.</p>
              )}
              <p className={styles.estimate}>
                10-year estimate (since {longDay(est?.since)}): {pct(est?.perYearPct)} a year, right{' '}
                {pct(est?.rightPct, { signed: false, digits: 0 })} of {est?.trades} trades, deepest
                fall {pct(est?.worstDropPct)}.
              </p>
              <WatchList strategy={s} trendDays={rules.trendDays} />
            </Card>
          );
        })}
      </div>

      {started &&
        keys.map((key) => (
          <TradeTables key={key} strategy={strategies[key]} amount={settings.amount} />
        ))}

      <Card title="The rules" compact>
        <ul className={styles.rules}>
          <li>
            <strong>Buy</strong> at the close when the price is above its {rules.trendDays}-day
            average (the trend is up) and has just fallen sharply in the last day or two (2-day RSI
            under {rules.rsiBuyBelow}). The most oversold go first.
          </li>
          <li>
            <strong>Sell</strong> at the close when the price bounces back above its{' '}
            {rules.exitAverageDays}-day average, or after {rules.maxHoldDays} trading days at most.
          </li>
          <li>
            The money is split in 3 parts, so at most 3 trades are open at once. A part not in a
            trade is counted at {(rules.cashRate * 100).toFixed(1)}% a year, as in a savings ETF.
          </li>
          <li>
            Results count dividends but no trading costs or tax. US stocks need a USD account to
            avoid a currency fee on each trade.
          </li>
        </ul>
        <p className={styles.note}>
          Past results are no promise. These are pretend trades from rules, not financial advice.
        </p>
      </Card>
    </div>
  );
}

const ORDER = { bought: 0, holding: 1, full: 2, possible: 3, far: 4, trend: 5 };

/** What a stock needs for a buy at the next close, in words. */
function nextClose(w, trendDays) {
  switch (w.state) {
    case 'bought':
      return 'Bought at this close';
    case 'holding':
      return 'In a trade';
    case 'full':
      return 'Buy signal, but 3 trades are open';
    case 'possible':
      if (w.nextPct >= 0.05)
        return `Buys unless it rises more than ${pct(w.nextPct, { digits: 2 })}`;
      if (w.nextPct > -0.05) return 'Buys if it ends flat or lower';
      return `Buys if it falls more than ${pct(-w.nextPct, { signed: false })}`;
    case 'far':
      return 'No buy near: it rose too much';
    default:
      return `Below its ${trendDays}-day average: no buys`;
  }
}

/** Every stock of a list at the latest close, with what it needs for a buy at the next one. */
function WatchList({ strategy, trendDays }) {
  const rows = [...(strategy.watch ?? [])].sort(
    (a, b) => ORDER[a.state] - ORDER[b.state] || (b.nextPct ?? 0) - (a.nextPct ?? 0),
  );
  if (rows.length === 0) return null;
  return (
    <div className={styles.watch}>
      <h3 className={styles.subhead}>
        Stocks it watches ({rows.length}) · at the {day(strategy.asOf)} close
      </h3>
      <table className={`${styles.table} ${styles.watchTable} tabular-nums`}>
        <thead>
          <tr>
            <th scope="col">Stock</th>
            <th scope="col" className={styles.num}>
              Last move
            </th>
            <th scope="col">Next close</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((w) => (
            <tr key={w.symbol}>
              <td>
                <Link href={`/positions/${encodeURIComponent(w.symbol)}`}>{ticker(w.symbol)}</Link>
                <span className={styles.under}>${w.price.toFixed(2)}</span>
              </td>
              <td className={`${styles.num} ${tone(w.changePct)}`}>{pct(w.changePct)}</td>
              <td
                className={
                  w.state === 'trend' || w.state === 'far'
                    ? styles.muted
                    : w.state === 'possible' && w.nextPct < -0.05
                      ? ''
                      : styles.near
                }
              >
                {nextClose(w, trendDays)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A list's open paper trades, its closed ones (10 at a time) and its months. */
function TradeTables({ strategy, amount }) {
  const [shown, setShown] = useState(PAGE);
  const part = amount / strategy.slots;
  return (
    <Card title={`${strategy.label} risk: trades`}>
      <h3 className={styles.subhead}>Open ({strategy.open.length})</h3>
      {strategy.open.length === 0 ? (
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
                <th scope="col" className={`${styles.num} ${styles.wide}`}>
                  Sell by
                </th>
              </tr>
            </thead>
            <tbody>
              {strategy.open.map((t) => (
                <tr key={t.symbol}>
                  <td>
                    <Link href={`/positions/${encodeURIComponent(t.symbol)}`}>
                      {ticker(t.symbol)}
                    </Link>
                  </td>
                  <td>
                    {day(t.buyDate)} <span className={styles.muted}>${t.buyPrice.toFixed(2)}</span>
                  </td>
                  <td className={styles.num}>${t.price.toFixed(2)}</td>
                  <td className={`${styles.num} ${tone(t.returnPct)}`}>
                    {pct(t.returnPct)}
                    <span className={styles.under}>
                      {money((part * t.returnPct) / 100, { signed: true })}
                    </span>
                  </td>
                  <td className={`${styles.num} ${styles.wide}`}>{t.sellBy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3 className={styles.subhead}>Closed ({strategy.trades.length})</h3>
      {strategy.trades.length === 0 ? (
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
                {strategy.trades.slice(0, shown).map((t) => (
                  <tr key={`${t.symbol}-${t.buyDate}`}>
                    <td>
                      <Link href={`/positions/${encodeURIComponent(t.symbol)}`}>
                        {ticker(t.symbol)}
                      </Link>
                    </td>
                    <td>
                      {day(t.buyDate)}{' '}
                      <span className={styles.muted}>${t.buyPrice.toFixed(2)}</span>
                    </td>
                    <td>
                      {day(t.sellDate)}{' '}
                      <span className={styles.muted}>${t.sellPrice.toFixed(2)}</span>
                      <span className={styles.under}>
                        {t.days} day{t.days === 1 ? '' : 's'} ·{' '}
                        {t.reason === 'bounce' ? 'bounced' : 'time up'}
                      </span>
                    </td>
                    <td className={`${styles.num} ${tone(t.returnPct)}`}>
                      {pct(t.returnPct)}
                      <span className={styles.under}>
                        {money((part * t.returnPct) / 100, { signed: true })}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {strategy.trades.length > shown && (
            <button type="button" className={styles.more} onClick={() => setShown((n) => n + PAGE)}>
              Show {Math.min(PAGE, strategy.trades.length - shown)} more
            </button>
          )}
        </>
      )}

      {strategy.months.length > 0 && (
        <>
          <h3 className={styles.subhead}>By month</h3>
          <ul className={`${styles.months} tabular-nums`}>
            {strategy.months.map((m) => (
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
  );
}
