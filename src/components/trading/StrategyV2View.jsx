'use client';

import {
  ChevronRight,
  Download,
  FileArchive,
  FileOutput,
  FileText,
  ListChecks,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Modal, ModalHeaderAction } from '@/components/common/Modal';
import { PillSwitch } from '@/components/common/PillSwitch';
import { PlanSheet } from '@/components/calculator/PlanSheet';
import { PdfPreview } from '@/components/tax/PdfPreview';
import { buildStrategiesPdf, intradaySections, swingSections } from '@/lib/export/strategiesPdf';
import { STRATEGIES } from '@/lib/swing/strategy';
import { CANCEL_REASONS, V1_VARIANTS_NOTE } from '@/lib/swing/swingV2';
import { guideBlocks } from '@/lib/export/guideBlocks';
import { IntradayGuide } from './IntradayView';
import { Busy, Loading, Updating } from './Loading';
import { STOCK_NAMES, SwingGuideContent } from './SwingRulesGuide';
import guideStyles from './SwingRulesGuide.module.css';
import styles from './SwingView.module.css';
import v2 from './StrategyV2.module.css';
import menuStyles from '@/components/common/ExportButton.module.css';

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
      <Card
        title={title}
        actions={
          <Button
            variant="primary"
            onClick={() => saveRun({ action: 'start', amount: run.amount })}
            disabled={saving}
          >
            Start
          </Button>
        }
      >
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

const LIVE_MS = 5 * 1000;

/**
 * The market's price now for each open trade's stock, from the same live route as the stock
 * page's chart, read every 5 seconds while the page is in view: for reference only. Stops,
 * targets and results use completed bars, never these quotes.
 */
export function useLiveQuotes(symbols) {
  const key = [...new Set(symbols)].sort().join(',');
  const [quotes, setQuotes] = useState({});
  useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    let busy = false;
    const read = async () => {
      if (busy || document.visibilityState === 'hidden') return;
      busy = true;
      const got = await Promise.all(
        key.split(',').map((sym) =>
          fetch(`/api/instruments/${encodeURIComponent(sym)}/tick`, { cache: 'no-store' })
            .then((res) => (res.ok ? res.json() : null))
            .then((tick) =>
              tick?.price > 0 ? [sym, { price: tick.price, marketTime: tick.time }] : null,
            )
            .catch(() => null),
        ),
      );
      busy = false;
      if (!alive) return;
      // A stock whose read failed this time keeps its last quote
      setQuotes((was) => ({ ...was, ...Object.fromEntries(got.filter(Boolean)) }));
    };
    read();
    const timer = window.setInterval(read, LIVE_MS);
    document.addEventListener('visibilitychange', read);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', read);
    };
  }, [key]);
  return quotes;
}

/** An open trade's live quote line ('live $465.15'), or nothing when there is none. */
export function LiveQuote({ quote }) {
  if (!(quote?.price > 0)) return null;
  const at = quote.marketTime ? ` at ${clock(quote.marketTime)}` : '';
  return (
    <span className={styles.under} title={`Live quote${at}, for reference only`}>
      live {usd(quote.price)}
    </span>
  );
}

/**
 * What an open trade would show at the live quote, costs so far included: { pnl, returnPct }, or
 * null without a quote. An estimate for reference only; the trade's Result stays on completed bars.
 */
export function liveEstimate(t, quote) {
  if (!(quote?.price > 0) || !(t?.qty > 0) || !(t.buyPrice > 0)) return null;
  const pnl = t.pnl + t.qty * (quote.price - t.price);
  return { pnl, returnPct: (pnl / (t.qty * t.buyPrice)) * 100 };
}

/** An open trade's live estimate line ('live ≈ +$5.86 (+0.9%)'), or nothing. */
export function LiveEstimate({ t, quote, short = false }) {
  const e = liveEstimate(t, quote);
  if (!e) return null;
  return (
    <span className={styles.under} title="At the live quote: an estimate, for reference only">
      {/* On a phone, under the live quote in the narrow stock column: the percentage only */}
      {short
        ? `≈ ${pct(e.returnPct)}`
        : `live ≈ ${money(e.pnl, { signed: true })} (${pct(e.returnPct)})`}
    </span>
  );
}

/** Open trades and closed ones (10 at a time), for a swing or intraday portfolio. */
export function Trades({ title, className, open, trades, intraday, children }) {
  const [shown, setShown] = useState(PAGE);
  const live = useLiveQuotes(open.map((t) => t.symbol));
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
        <>
          <p className={styles.note}>
            {intraday ? '5-min' : 'Hourly'} is the last completed {intraday ? '5-minute' : 'hourly'}{' '}
            bar, which the stops, targets and results use. Live is the market’s quote, and “live ≈”
            what the trade would be at it: for reference only.
          </p>
          <div className={styles.tableWrap}>
            <table className={`${styles.table} tabular-nums`}>
              <thead>
                <tr>
                  <th scope="col">Stock</th>
                  <th scope="col">Bought</th>
                  <th scope="col" className={`${styles.num} ${v2.phoneHide}`}>
                    {intraday ? '5-min' : 'Hourly'} / Live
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
                      <span className={v2.phoneOnly}>
                        <LiveQuote quote={live[t.symbol]} />
                        <LiveEstimate t={t} quote={live[t.symbol]} short />
                      </span>
                    </td>
                    <td>
                      {intraday ? clock(t.buyTime) : shortDay(t.buyDay)}
                      <span className={styles.under}>{usd(t.buyPrice)}</span>
                    </td>
                    <td className={`${styles.num} ${v2.phoneHide}`}>
                      {usd(t.price)}
                      <LiveQuote quote={live[t.symbol]} />
                    </td>
                    <td className={`${styles.num} ${v2.phoneHide}`}>{qtyText(t.qty)}</td>
                    <td className={`${styles.num} ${tone(t.returnPct)}`}>
                      {pct(t.returnPct)}
                      <span className={styles.under}>{money(t.pnl, { signed: true })}</span>
                      <span className={v2.phoneHide}>
                        <LiveEstimate t={t} quote={live[t.symbol]} />
                      </span>
                    </td>
                    <td>
                      <Levels t={t} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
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

/** The card button V1 has: a list's stocks, with how many are in a trade or near a buy. */
function WatchCardButton({ count, parts, empty, accent, near, onOpen }) {
  const line = parts.filter(Boolean).join(' · ');
  return (
    <button
      type="button"
      className={`${styles.watchButton} ${styles[`watch_${accent}`]} ${near ? styles.watchNear : ''}`}
      onClick={onOpen}
    >
      <ListChecks size={16} aria-hidden="true" className={styles.watchIcon} />
      <span className={styles.watchText}>
        <strong>Stocks it watches ({count})</strong>
        <span className={styles.muted}>{line || empty}</span>
      </span>
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  );
}

const SIGNAL = {
  buy: ['emerald', 'Buys at the next open'],
  full: ['amber', 'Signal, but 3 trades are open'],
  holding: ['blue', 'Signal, already in a trade'],
  cooldown: ['amber', 'Signal, sold too recently'],
  limit: ['amber', 'Signal, bought twice in 5 days'],
};

/** Swing V2A, V2B, V2C or V2D: Medium and Higher, each its own portfolio. */
export function SwingV2View({ data, failed, saving, error, saveRun, panel, setPanel }) {
  const [confirmStop, setConfirmStop] = useState(false);
  if (failed)
    return (
      <p className={styles.note}>This strategy could not be loaded just now. Try again shortly.</p>
    );
  if (!data) {
    return <Loading text="Reading 10 years of daily prices and 3 years of hourly prices…" />;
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
        open={panel === 'signals' || keys.includes(panel)}
        closeLabel="Close"
        panelClassName={panel === 'signals' ? styles.sheetBoth : ''}
        onClose={() => setPanel(null)}
        title={
          keys.includes(panel)
            ? `${r.portfolios[panel].label} risk: stocks it watches · at the ${shortDay(r.asOf)} close`
            : `Stocks it watches · at the ${shortDay(r.asOf)} close`
        }
        wide
      >
        <div className={panel === 'signals' ? styles.watchGrid : undefined}>
          {(keys.includes(panel) ? [panel] : keys).map((k) => (
            <section key={k}>
              {panel === 'signals' && (
                <h3 className={styles.watchTitle}>
                  <span className={`${styles.dot} ${styles[`dot_${k}`]}`} aria-hidden="true" />
                  {r.portfolios[k].label} risk
                </h3>
              )}
              <StockStates portfolio={r.portfolios[k]} recovery={r.version.entry === 'recovery'} />
            </section>
          ))}
        </div>
      </PlanSheet>

      <RunControls
        run={run}
        perList
        title={`Start Swing ${r.label}: ${r.name.toLowerCase()}`}
        lead={`${r.description}. ${r.version.entry === 'recovery' ? "It starts from V1's signal but waits for a recovery before buying" : 'It buys on the same signal as V1'}, at the next day's open, on the same stocks as V1, and runs both lists as separate portfolios with their own money. It runs beside V1 and the other versions without touching them.`}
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
      {r.hourlyFailed?.length > 0 && (
        <p className={`${v2.banner} ${v2.bannerBad}`}>
          Hourly prices could not be read for {r.hourlyFailed.map(tick).join(', ')}. Their stops and
          targets are judged on daily bars until they come back, so the backtests using them are
          marked incomplete. They are read again within the hour.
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
                <p className={styles.note}>Starts recording when you press Start.</p>
              )}
              {p.summary && p.trades.length > 0 && <ExitMix trades={p.trades} />}
              {e && (
                <p className={styles.estimate}>
                  {e.incomplete && (
                    <strong>
                      Incomplete: no hourly prices for {e.incomplete.hourly.map(tick).join(', ')}
                      {e.incomplete.from ? ` from ${longDay(e.incomplete.from)}` : ''}.{' '}
                    </strong>
                  )}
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
              <WatchCardButton
                count={p.symbols.length}
                accent={k}
                near={p.pending.length > 0}
                parts={[
                  p.open.length ? `${p.open.length} in a trade` : null,
                  p.pending.length
                    ? `${p.pending.length} ${run.start && !run.paused ? 'buys at the next open' : 'with a signal'}`
                    : null,
                  p.candidates?.length ? `${p.candidates.length} waiting for a recovery` : null,
                ]}
                empty={`None close to a buy at the ${shortDay(r.asOf)} close`}
                onOpen={() => setPanel(k)}
              />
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

/** How the closed trades ended: '3 target · 2 stop · 1 time up'. */
function ExitMix({ trades }) {
  const counts = {};
  for (const t of trades) counts[t.reason] = (counts[t.reason] || 0) + 1;
  return (
    <p className={v2.pending}>
      Exits:
      {Object.entries(counts)
        .sort((a, b) => b[1] - a[1])
        .map(([reason, n]) => (
          <span key={reason} className={v2[`reason_${reason}`]}>
            {n} {REASON[reason] || reason}
          </span>
        ))}
    </p>
  );
}

/** Every stock of a list and what it is doing now: in a trade, buying, waiting, or nothing. */
function StockStates({ portfolio, recovery }) {
  const state = (sym) => {
    const held = portfolio.open.find((t) => t.symbol === sym);
    if (held) return ['blue', `In a trade since ${shortDay(held.buyDay)}, ${pct(held.returnPct)}`];
    if (portfolio.pending.some((x) => x.symbol === sym))
      return [
        'emerald',
        recovery ? 'Recovered: buys at the next open' : 'Signal: buys at the next open',
      ];
    const cancelled = portfolio.cancelled?.find(
      (c) => c.symbol === sym && c.time.slice(0, 10) >= (portfolio.asOf ?? ''),
    );
    if (cancelled)
      return [
        'red',
        `Recovered, but could not buy at the open (${CANCEL_REASONS[cancelled.reason] || cancelled.reason}): not tried again`,
      ];
    const sig = portfolio.signals.find((x) => x.symbol === sym);
    const cand = portfolio.candidates?.find((c) => c.symbol === sym);
    const left = cand ? `${cand.sessionsLeft} day${cand.sessionsLeft === 1 ? '' : 's'} left` : '';
    if (recovery && cand && sig && sig.state !== 'buy' && SIGNAL[sig.state])
      return [
        'amber',
        `Recovered, but ${SIGNAL[sig.state][1].replace(/^Signal, /, '')}: still watching · ${left}`,
      ];
    if (sig && SIGNAL[sig.state]) return SIGNAL[sig.state];
    if (cand)
      return [
        'amber',
        `Dipped ${shortDay(cand.day)}: waiting for a close above the day before's high · ${left}`,
      ];
    return ['neutral', 'No signal'];
  };
  const order = { blue: 0, emerald: 1, amber: 2, red: 3, neutral: 4 };
  const rows = portfolio.symbols
    .map((sym) => ({ sym, badge: state(sym) }))
    .sort((x, y) => order[x.badge[0]] - order[y.badge[0]]);
  return (
    <table className={`${styles.table} ${styles.watchTable} tabular-nums`}>
      <thead>
        <tr>
          <th scope="col">Stock</th>
          <th scope="col">Now</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ sym, badge: [t, text] }) => (
          <tr key={sym}>
            <td>
              <Link href={`/positions/${encodeURIComponent(sym)}`}>{tick(sym)}</Link>
              <span className={styles.under}>{STOCK_NAMES[sym] ?? ''}</span>
            </td>
            <td>
              <Badge tone={t} className={styles.stateBadge}>
                {text}
              </Badge>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The line under the swing versions: every version watches the same two lists, with a button that
 * opens them side by side, marking the stocks on both lists and those on one only.
 */
export function SameStocks() {
  const [open, setOpen] = useState(false);
  const lists = Object.values(STRATEGIES);
  const inAll = (sym) => lists.every((l) => l.symbols.includes(sym));
  return (
    <>
      <p className={v2.sameStocks}>
        <span>
          Every version, V1 to V2D, watches the same stocks:{' '}
          {lists.map((l) => `${l.label} ${l.symbols.length}`).join(' · ')}.
        </span>
        <button type="button" className={v2.linkButton} onClick={() => setOpen(true)}>
          See the stocks
        </button>
      </p>
      <PlanSheet
        open={open}
        closeLabel="Close"
        panelClassName={styles.sheetBoth}
        onClose={() => setOpen(false)}
        title="The stocks every version watches"
        wide
      >
        <p className={styles.lead}>
          V1, V2A, V2B, V2C and V2D all use these two lists, and never change them. Only the rules
          differ. The green stocks on a card are just the ones from that list with a signal at the
          last close, so the two cards can show different stocks.
        </p>
        <div className={styles.watchGrid}>
          {lists.map((l) => (
            <section key={l.key}>
              <h3 className={styles.watchTitle}>
                <span className={`${styles.dot} ${styles[`dot_${l.key}`]}`} aria-hidden="true" />
                {l.label} risk · {l.symbols.length} stocks{' '}
                <span className={styles.muted}>· {l.description}</span>
              </h3>
              <table className={`${styles.table} ${styles.watchTable}`}>
                <tbody>
                  {l.symbols.map((sym) => (
                    <tr key={sym}>
                      <td>
                        <Link href={`/positions/${encodeURIComponent(sym)}`}>{tick(sym)}</Link>
                        <span className={styles.under}>{STOCK_NAMES[sym] ?? ''}</span>
                      </td>
                      <td>
                        <Badge
                          tone={inAll(sym) ? 'neutral' : l.key === 'medium' ? 'blue' : 'purple'}
                        >
                          {inAll(sym) ? 'On both lists' : `Only ${l.label}`}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      </PlanSheet>
    </>
  );
}

export function SwingV2Guide({ report }) {
  const v = report.version;
  const rules = report.rules;
  const hourlySince = Object.values(report.estimates?.[report.key] ?? {})[0]?.hourlySince;
  return (
    <div className={guideStyles.guide}>
      <p className={guideStyles.lead}>
        {report.description}. The app does all of it on its own. Medium and Higher are two separate
        portfolios, each with its own money; V1, V2A, V2B, V2C and V2D never share money or trades,
        and the same stock can be held by several at once.
      </p>
      <section>
        <h4>
          <span className={`${guideStyles.mark} ${guideStyles.emerald}`} aria-hidden="true" />
          {v.entry === 'recovery'
            ? 'When to buy: the dip, then a recovery'
            : 'When to buy (the same signal as V1)'}
        </h4>
        <ol>
          {v.entry === 'recovery' && (
            <>
              <li>
                <strong>The dip:</strong> V1&apos;s signal at a close (above the {rules.trendDays}
                -day average, 2-day RSI under {rules.rsiBuyBelow}) only puts the stock on a
                watchlist. Nothing is bought yet.
              </li>
              <li>
                <strong>The recovery:</strong> a completed close above the day before&apos;s high,
                still above the {rules.trendDays}-day average, on any of the {v.candidateDays}{' '}
                trading days after the dip, confirms it. It buys at the next day&apos;s open, and at
                that open only.
              </li>
              <li>
                A recovery the limits below block (3 trades open, the wait after a sale, 2 buys in 5
                days) is not bought; the stock keeps watching and may recover again by day{' '}
                {v.candidateDays}. After that day&apos;s close, a stock with no buy waiting leaves
                the watchlist; a later dip can put it back. A stock is never on the watchlist twice,
                and a second dip does not restart its days.
              </li>
              <li>
                A confirmed buy that cannot happen at its open (new buys paused, not enough cash) is
                cancelled with the reason, and is not tried again.
              </li>
            </>
          )}
          {v.entry !== 'recovery' && (
            <>
              <li>
                At the close, a stock is above its {rules.trendDays}-day average and its 2-day RSI
                is under {rules.rsiBuyBelow}: a sharp dip in an uptrend. The most oversold go first.
              </li>
              <li>
                <strong>It buys at the next day&apos;s open</strong>, not at that close: the signal
                is only known once the close is in. (V1 records its buy at the signal&apos;s close,
                which makes V1 look a little better than anyone could really do.)
              </li>
            </>
          )}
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
            Stops and targets are checked on hourly prices from{' '}
            {hourlySince ? longDay(hourlySince) : 'Feb 1, 2024'} (the provider keeps about 2 years
            of them), and only on each day&apos;s open, high, low and close before that. Where
            hourly prices could not be read, the result is marked incomplete.
          </li>
          <li>
            When one hour (or one day) touches both the stop and the target, the stop is counted and
            the trade is flagged as ambiguous: the order inside it is unknown, so the worse case is
            assumed, not known.
          </li>
          <li>A price that opens past a stop or target sells at that open, not at the stop.</li>
          <li>
            Each trade pays {(rules.costEachWay * 100).toFixed(2)}% each way for the spread and
            slippage. Unused cash earns {(rules.cashRate * 100).toFixed(1)}% a year, as in V1.
            Dividends are counted.
          </li>
          <li>Pause buys stops new buys only; what is open is still sold by its rules.</li>
          <li>
            The stock lists were chosen knowing which companies did well, so every backtest here
            looks better than a test with lists picked at the time would.
          </li>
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
  'no-range': ['neutral', 'No trade today: a 9:30–10:00 price is missing'],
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
    return <Loading text="Reading 60 days of 5-minute prices…" />;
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
      {run.start && r.arrivals === 'partial' && (
        <p className={v2.banner}>
          For some signals today the app has no record of when it first saw the price, so those buys
          were timed at the next bar&apos;s open, as in the backtest.
        </p>
      )}
      {run.start && r.arrivals === 'not-recorded' && (
        <p className={v2.banner}>
          When each price arrived is not being recorded just now, so paper buys are timed at the
          next bar&apos;s open, as in the backtest, not at the first bar after the signal was seen.
        </p>
      )}

      <div className={run.start ? styles.grid : undefined}>
        <Card title="Intraday V2" subtitle={r.description} className={styles.accent_intraday}>
          {sum ? (
            <PortfolioStats sum={sum} />
          ) : (
            <p className={styles.note}>Starts recording when you press Start.</p>
          )}
          <p className={styles.estimate}>
            Last {est.days} trading days (since {longDay(est.since)}):{' '}
            {pct(est.returnPct, { digits: 2 })} in all, {pct(est.perMonthPct, { digits: 2 })} a
            month, right {pct(est.rightPct, { signed: false, digits: 0 })} of {est.trades} trades,
            deepest fall {pct(est.worstDropPct)}. Yahoo keeps 60 days of 5-minute prices, so this is
            a short test.
          </p>
          <WatchCardButton
            count={r.watch.length}
            accent="intraday"
            near={r.watch.some((w) => badge(w)?.[0] === 'emerald')}
            parts={[
              r.watch.filter((w) => w.state === 'holding').length
                ? `${r.watch.filter((w) => w.state === 'holding').length} in a trade`
                : null,
              r.watch.filter((w) => w.state !== 'holding' && badge(w)?.[0] === 'emerald').length
                ? `${r.watch.filter((w) => w.state !== 'holding' && badge(w)?.[0] === 'emerald').length} within 0.3% of a buy or buying`
                : null,
            ]}
            empty="None close to a buy"
            onOpen={() => setPanel('watch')}
          />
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

export function IntradayV2Guide({ report }) {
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
          <li>
            The close is above the opening range&apos;s high (9:30 to 10:00). If any of the six bars
            from 9:30 to 9:55 is missing, the stock is not traded that day.
          </li>
          <li>
            That bar&apos;s volume is above the average of the {rules.volumeBars} bars before it,
            not counting itself. Early in the day those include the end of the previous session;
            with fewer than {rules.volumeBars} bars there is no signal yet.
          </li>
          <li>The close is above the day&apos;s VWAP (the average price paid today, by volume).</li>
          <li>
            Fewer than {rules.maxOpen} trades are open, fewer than {rules.maxEntriesPerDay} buys
            today and fewer than {rules.maxEntriesPerSymbol} of this stock.
          </li>
        </ol>
        <p>
          It buys at the <strong>next bar&apos;s open</strong>, a third of the money each. When a
          bar reaches the app late, the buy is at the first bar starting after the app first
          observed it, never earlier (the app&apos;s own time of seeing it, not the
          provider&apos;s). No buy comes from a bar ending at the close. After a sale, the stock
          waits {rules.cooldownMinutes} minutes and must make a new high since that sale before it
          can buy again.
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
            <strong>The close:</strong> at the close of the day&apos;s last regular bar (3:55 PM, or
            12:55 PM on a half day). Nothing is held overnight.
          </li>
          <li>
            <strong>The loss limit:</strong> once the day&apos;s realised loss, fees included,
            reaches {rules.maxDailyLossPct}% of the starting amount, what is open sells at the next
            bar&apos;s open and nothing more buys that day. Losses on trades still open do not count
            towards it.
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
            Each day runs on the market&apos;s own hours from the price data: a half day closes at
            1:00 PM, holidays have no session, and a day with no known hours is not traded. The bar
            Yahoo adds at the closing bell is after-hours and is left out.
          </li>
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
          <li>
            The 60-day backtest assumes each bar arrived the moment it ended: it does not model
            prices coming in late.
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

// The last comparison of each kind, shown at once when the page comes back to it while a fresh
// one loads
const compareCache = {};

/** Every version side by side: paper results since each start, and the backtests. */
export function CompareView({ kind }) {
  const [fresh, setFresh] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(`/api/swing/compare?kind=${kind}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error())))
      .then((json) => {
        compareCache[json.kind] = json;
        if (alive) setFresh(json);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [kind]);
  const data = fresh?.kind === kind ? fresh : compareCache[kind];
  const updating = fresh?.kind !== kind && !failed;
  if (!data) {
    if (failed) return <p className={styles.note}>The comparison could not be loaded just now.</p>;
    return <Loading text="Working out every version…" cards={1} />;
  }
  const rows = data.rows;
  const holdLabel = kind === 'intraday' ? 'Avg hold (min)' : 'Avg hold (days)';
  // A comparison-only row (V1 normalised, V1 at the next open) has no paper trading: the backtest table only
  const groupsOf = (part) => {
    const shown = part === 'paper' ? rows.filter((r) => !r.comparison) : rows;
    return kind === 'swing'
      ? ['medium', 'higher'].map((p) => [
          shown.find((r) => r.portfolio === p)?.portfolioLabel,
          shown.filter((r) => r.portfolio === p),
        ])
      : [[null, shown]];
  };
  const span = rows.find((r) => r.estimate?.until)?.estimate ?? null;
  const rateKey = kind === 'intraday' ? 'perMonthPct' : 'perYearPct';
  const rateLabel = kind === 'intraday' ? 'A month' : 'A year';

  const table = (part, title, note) => {
    const groups = groupsOf(part);
    const cardRows = groups.flatMap(([, list]) => list);
    const best = (list, key) => {
      // A comparison-only row (V1 normalised) is shown, never marked best
      const values = list
        .filter((r) => !r.comparison && !r[part]?.incomplete)
        .map((r) => r[part]?.[key])
        .filter((v) => v != null);
      if (values.length < 2) return null;
      return key === 'worstDropPct' ? Math.max(...values) : Math.max(...values);
    };
    const cols =
      part === 'estimate' ? [[rateKey, rateLabel, (n) => pct(n), true], ...COLUMNS] : COLUMNS;
    return (
      <Card title={title} actions={part === 'paper' && updating ? <Updating /> : null}>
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
                              ? `since ${longDay(r.estimate.since)}${r.estimate.incomplete ? ' · incomplete prices' : ''}${assumedStops(r.estimate)}`
                              : ''}
                        </span>
                      </td>
                      {cols.map(([key, , fmt, mark]) => {
                        const value = r[part]?.[key];
                        const top =
                          mark &&
                          !r.comparison &&
                          !r[part]?.incomplete &&
                          value != null &&
                          value === best(list, key);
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
          {cardRows.map((r) => (
            <div key={r.key} className={v2.compareCard}>
              <h4>
                {r.name}
                {kind === 'swing' && <span className={styles.muted}> · {r.portfolioLabel}</span>}
              </h4>
              {part === 'estimate' && r.estimate?.ambiguous ? (
                <p className={styles.note}>{assumedStops(r.estimate).replace(' · ', '')}</p>
              ) : null}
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
          ? `Every row covers the same days${span ? `, ${longDay(span.since)} to ${longDay(span.until)}` : ''}, and every yearly rate is by calendar time. V1 (original) buys at the signal's own close and pays no costs; V2 buys at the next day's open, pays 0.05% each way and counts the stop first when a bar touches both. V1 normalised runs V1's rules on V2's terms, for a like-for-like comparison. ${V1_VARIANTS_NOTE}`
          : "V1 (original) buys at the breakout bar's close and pays 0.03% each way; V2 buys at the next bar's open and pays 0.05%. Two comparison rows run V1's rules at 0.05%: one still buying at the close, one at the next bar's open, so the difference each change makes is plain. They are not portfolios. None of these backtests models prices arriving late. 60 days is a short test.",
      )}
    </>
  );
}

// The V1 variants' trades whose stop was assumed first on a day with only a daily bar
const assumedStops = (e) =>
  e?.ambiguous ? ` · ${e.ambiguous} stop${e.ambiguous === 1 ? '' : 's'} assumed first` : '';

const getJson = async (url) => {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.json();
};

/** A guide drawn off screen, read back as blocks for the PDF. */
function guideBlocksOf(element) {
  const box = document.createElement('div');
  const root = createRoot(box);
  flushSync(() => root.render(element));
  const blocks = guideBlocks(box);
  root.unmount();
  return blocks;
}

/** Every strategy of a tab in one PDF, section by section, from the page's own reports. */
export function StrategiesExport({ kind, onClose }) {
  const build = async () => {
    const compare = getJson(`/api/swing/compare?kind=${kind}`);
    let sections;
    let guides;
    if (kind === 'intraday') {
      const [v1, r2] = await Promise.all([
        getJson('/api/swing/intraday'),
        getJson('/api/swing/v2?key=intraday-v2'),
      ]);
      sections = intradaySections(v1, r2);
      guides = [
        <IntradayGuide key="v1" report={v1.report} amount={v1.settings.intradayAmount} />,
        <IntradayV2Guide key="v2" report={r2.report} />,
      ];
    } else {
      const keys = ['swing-v2a', 'swing-v2b', 'swing-v2c', 'swing-v2d'];
      const [v1, ...reports] = await Promise.all([
        getJson('/api/swing'),
        ...keys.map((k) => getJson(`/api/swing/v2?key=${k}`)),
      ]);
      sections = swingSections(v1, Object.fromEntries(keys.map((k, i) => [k, reports[i].report])));
      guides = [
        <SwingGuideContent key="v1" amount={v1.settings.amount} />,
        ...reports.map((r) => <SwingV2Guide key={r.report.key} report={r.report} />),
      ];
    }
    // Each section explains its rules in the page's own words
    sections.forEach((section, i) => {
      section.guide = guideBlocksOf(guides[i]);
    });
    const { rows } = await compare;
    return buildStrategiesPdf({ kind, rows, sections });
  };
  return (
    <PdfExport
      title={
        kind === 'intraday' ? 'Export · Every intraday strategy' : 'Export · Every swing strategy'
      }
      name={`${kind === 'intraday' ? 'intraday' : 'swing'}-strategies`}
      build={build}
      deps={[kind]}
      onClose={onClose}
    />
  );
}

/**
 * Downloads the paper-trading trial's data as one ZIP for a review: every strategy, from the
 * trial's first session to the latest completed one (trades, a daily summary, signals and
 * executions, the jobs' logs and the configuration). Throws when it could not be made.
 */
async function downloadTrialZip() {
  const res = await fetch('/api/swing/export', { cache: 'no-store' });
  if (!res.ok) throw new Error('export failed');
  const name =
    /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] ||
    `paper-trading-export-${new Date().toLocaleDateString('en-CA')}.zip`;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const MENU_WIDTH = 260;

/**
 * The page's Export button: a menu with the tab's strategies as a PDF (opened as a preview) or
 * the whole trial's data as a ZIP (downloaded straight away). The menu is drawn over the page,
 * kept on screen under the button.
 */
export function ExportMenu({ kind, onPdf, onError }) {
  const [place, setPlace] = useState(null);
  const [busy, setBusy] = useState(false);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const open = place !== null;
  useEffect(() => {
    if (!open) return undefined;
    const close = () => setPlace(null);
    const onPointerDown = (event) => {
      if (!buttonRef.current?.contains(event.target) && !menuRef.current?.contains(event.target))
        close();
    };
    const onKeyDown = (event) => event.key === 'Escape' && close();
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  const toggle = () => {
    if (open) return setPlace(null);
    const box = buttonRef.current.getBoundingClientRect();
    const left = Math.min(Math.max(8, box.right - MENU_WIDTH), window.innerWidth - MENU_WIDTH - 8);
    setPlace({ top: box.bottom + 8, left: Math.max(8, left) });
  };
  const zip = async () => {
    setPlace(null);
    setBusy(true);
    onError?.(null);
    try {
      await downloadTrialZip();
    } catch {
      onError?.('The trial data could not be exported. Try again in a moment.');
    }
    setBusy(false);
  };
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={styles.headerButton}
        onClick={toggle}
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {busy ? (
          <span className={menuStyles.spinner} aria-hidden="true" />
        ) : (
          <FileOutput size={16} aria-hidden="true" />
        )}
        <span>{busy ? 'Preparing ZIP…' : 'Export'}</span>
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className={menuStyles.menu}
            role="menu"
            style={{ top: place.top, left: place.left, width: MENU_WIDTH }}
          >
            <button
              type="button"
              role="menuitem"
              className={menuStyles.item}
              onClick={() => {
                setPlace(null);
                onPdf();
              }}
            >
              <FileText size={16} aria-hidden="true" />
              <span className={menuStyles.itemText}>
                <strong>Strategies PDF</strong>
                <span>
                  Every {kind === 'intraday' ? 'intraday' : 'swing'} strategy, to read or share
                </span>
              </span>
            </button>
            <button type="button" role="menuitem" className={menuStyles.item} onClick={zip}>
              <FileArchive size={16} aria-hidden="true" />
              <span className={menuStyles.itemText}>
                <strong>Trial data (ZIP)</strong>
                <span>Every strategy since the trial began, for a review</span>
              </span>
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}

/** A PDF drawn first as a preview in a modal, then downloaded. */
function PdfExport({ title, name, build, deps, onClose }) {
  const [preview, setPreview] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let url = null;
    build()
      .then((doc) => {
        url = URL.createObjectURL(doc.output('blob'));
        if (alive) setPreview({ url, doc });
        else URL.revokeObjectURL(url);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  const file = `${name}-${new Date().toLocaleDateString('en-CA')}.pdf`;
  return (
    <Modal open onClose={onClose} title={title} page>
      <ModalHeaderAction>
        <Button
          variant="primary"
          size="sm"
          disabled={!preview}
          onClick={() => preview.doc.save(file)}
        >
          <Download size={14} aria-hidden="true" />
          Download PDF
        </Button>
      </ModalHeaderAction>
      {!preview && (
        <div className={v2.exportBar}>
          {failed ? (
            <span className={styles.muted}>The PDF could not be made.</span>
          ) : (
            <Busy text="Reading every strategy and making the PDF…" />
          )}
        </div>
      )}
      {preview && <PdfPreview url={preview.url} title={`${title} preview`} />}
    </Modal>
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
