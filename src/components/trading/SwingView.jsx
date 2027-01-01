'use client';

import { ArrowLeftRight, ChevronRight, Info, ListChecks } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { Modal } from '@/components/common/Modal';
import { PlanSheet } from '@/components/calculator/PlanSheet';
import { PageHeader } from '@/components/common/PageHeader';
import { PillSwitch } from '@/components/common/PillSwitch';
import { SideRailLayout } from '@/components/common/SideRail';
import { dayAfter, marketHoursOn } from '@/lib/market/marketHours';
import { IntradayView } from './IntradayView';
import { Loading, Updating } from './Loading';
import {
  CompareView,
  ExportMenu,
  IntradayV2View,
  SameStocks,
  StrategiesExport,
  LiveQuote,
  SwingV2View,
  useLiveQuotes,
} from './StrategyV2View';
import v2styles from './StrategyV2.module.css';
import { SwingRulesGuide } from './SwingRulesGuide';
import styles from './SwingView.module.css';

const AMOUNTS = [1000, 2000, 5000, 10000];
const SWING_VERSIONS = ['v1', 'v2a', 'v2b', 'v2c', 'v2d', 'compare'];
const INTRADAY_VERSIONS = ['v1', 'v2', 'compare'];
// Each kind's versions, as the tabs and the side menu name them
const VERSION_LABELS = {
  swing: [
    ['v1', 'V1'],
    ['v2a', 'V2A'],
    ['v2b', 'V2B'],
    ['v2c', 'V2C'],
    ['v2d', 'V2D'],
    ['compare', 'Compare'],
  ],
  intraday: [
    ['v1', 'V1'],
    ['v2', 'V2'],
    ['compare', 'Compare'],
  ],
};

// Where a kind and version live in the address (?tab=intraday&v=v2)
function signalsHref(kind, version) {
  const params = new URLSearchParams();
  if (kind === 'intraday') params.set('tab', 'intraday');
  if (version !== 'v1') params.set('v', version);
  const query = params.toString();
  return query ? `/signals?${query}` : '/signals';
}
// The run key of a version on a tab, for the V2 strategies
const runKeyOf = (tab, version) =>
  tab === 'intraday'
    ? version === 'v2'
      ? 'intraday-v2'
      : null
    : version.startsWith('v2')
      ? `swing-${version}`
      : null;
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
export function SwingView({ initialTab = 'swing', initialVersion = 'v1' }) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  // The stocks popup: 'all' (both lists side by side) or one list's key
  const [watching, setWatching] = useState(null);
  const [confirmStop, setConfirmStop] = useState(false);
  // An intraday alert opens the page on its tab (?tab=intraday)
  const [tab, setTab] = useState(initialTab === 'intraday' ? 'intraday' : 'swing');
  const [intraday, setIntraday] = useState(null);
  const [intradayFailed, setIntradayFailed] = useState(false);
  // The intraday tab's panels: 'watch', 'guide' or null
  const [intradayPanel, setIntradayPanel] = useState(null);
  // Each tab's version: V1 as it always was, the V2 strategies, or the comparison (?v=)
  const [swingVersion, setSwingVersion] = useState(
    initialTab !== 'intraday' && SWING_VERSIONS.includes(initialVersion) ? initialVersion : 'v1',
  );
  const [intradayVersion, setIntradayVersion] = useState(
    initialTab === 'intraday' && INTRADAY_VERSIONS.includes(initialVersion) ? initialVersion : 'v1',
  );
  const [runs, setRuns] = useState({});
  const [runsFailed, setRunsFailed] = useState({});
  const [runPanel, setRunPanel] = useState(null);
  const [exportKind, setExportKind] = useState(null);
  const [refreshing, setRefreshing] = useState({});
  const version = tab === 'intraday' ? intradayVersion : swingVersion;
  const runKey = runKeyOf(tab, version);

  // The trades first; the 10-year estimate and the XEQT comparison follow apart, and are kept
  // across reloads of the trades
  const load = () =>
    fetch('/api/swing?extras=later')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error())))
      .then((json) => {
        setData((d) => ({
          ...json,
          estimates: d?.estimates ?? null,
          holdPct: d?.holdPct ?? null,
        }));
        setFailed(false);
        return fetch('/api/swing?part=extras')
          .then((res) => (res.ok ? res.json() : null))
          .then((extras) => {
            if (extras) setData((d) => (d ? { ...d, ...extras } : d));
          })
          .catch(() => {});
      })
      .catch(() => setFailed(true));

  const loadIntraday = () =>
    fetch('/api/swing/intraday')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error())))
      .then((json) => {
        setIntraday(json);
        setIntradayFailed(false);
      })
      .catch(() => setIntradayFailed(true));

  // `shown`: the version was just opened, so its 'Updating…' clears when this is back; the minute
  // refresh is quiet
  // A swing version's trades come first; its backtests (slow to work out) follow apart and are
  // kept across refreshes
  const loadRun = (key, { shown = false } = {}) => {
    const swing = key !== 'intraday-v2';
    const run = fetch(`/api/swing/v2?key=${key}${swing ? '&estimates=later' : ''}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error())))
      .then((json) => {
        setRuns((m) => {
          const kept = m[key]?.report?.estimates;
          const report =
            swing && kept && !Object.keys(json.report.estimates ?? {}).length
              ? { ...json.report, estimates: kept }
              : json.report;
          return { ...m, [key]: { ...json, report } };
        });
        setRunsFailed((m) => ({ ...m, [key]: false }));
      })
      .catch(() => setRunsFailed((m) => ({ ...m, [key]: true })))
      .finally(() => {
        if (shown) setRefreshing((m) => ({ ...m, [key]: false }));
      });
    if (swing) {
      // Asked for only once the trades are back: working the backtests out keeps the server busy
      // for seconds, so it must never hold up today's trades
      run
        .then(() => fetch(`/api/swing/v2?key=${key}&part=estimates`))
        .then((res) => (res?.ok ? res.json() : null))
        .then((json) => {
          if (!json?.estimates) return;
          setRuns((m) =>
            m[key]
              ? {
                  ...m,
                  [key]: { ...m[key], report: { ...m[key].report, estimates: json.estimates } },
                }
              : m,
          );
        })
        .catch(() => {});
    }
    return run;
  };
  // A version opened by a click shows 'Updating…' until its fetch (in the effect below) is back
  const markOpened = (key) => {
    if (key) setRefreshing((m) => ({ ...m, [key]: true }));
  };

  useEffect(() => {
    load();
    loadIntraday();
  }, []);

  // A V2 strategy's report loads when its tab opens, and again every minute (intraday) or every
  // 5 minutes (swing, whose stops are checked on hourly prices) while it is open
  useEffect(() => {
    if (!runKey) return undefined;
    loadRun(runKey, { shown: true });
    const timer = window.setInterval(
      () => loadRun(runKey),
      runKey === 'intraday-v2' ? 60 * 1000 : 5 * 60 * 1000,
    );
    return () => window.clearInterval(timer);
  }, [runKey]);

  // While the intraday tab is open, its prices are read again every minute
  useEffect(() => {
    if (tab !== 'intraday') return undefined;
    const timer = window.setInterval(loadIntraday, 60 * 1000);
    return () => window.clearInterval(timer);
  }, [tab]);

  const setQuery = (nextTab, nextVersion) => {
    const url = new URL(window.location.href);
    if (nextTab === 'intraday') url.searchParams.set('tab', 'intraday');
    else url.searchParams.delete('tab');
    if (nextVersion && nextVersion !== 'v1') url.searchParams.set('v', nextVersion);
    else url.searchParams.delete('v');
    window.history.replaceState(null, '', url);
  };

  const chooseTab = (next) => {
    setTab(next);
    markOpened(runKeyOf(next, next === 'intraday' ? intradayVersion : swingVersion));
    setRunPanel(null);
    setQuery(next, next === 'intraday' ? intradayVersion : swingVersion);
  };

  // From the side menu: a kind and its version at once
  const chooseBoth = (nextTab, nextVersion) => {
    setTab(nextTab);
    if (nextTab === 'intraday') setIntradayVersion(nextVersion);
    else setSwingVersion(nextVersion);
    markOpened(runKeyOf(nextTab, nextVersion));
    setRunPanel(null);
    setQuery(nextTab, nextVersion);
  };

  const chooseVersion = (next) => {
    if (tab === 'intraday') setIntradayVersion(next);
    else setSwingVersion(next);
    markOpened(runKeyOf(tab, next));
    setRunPanel(null);
    setQuery(tab, next);
  };

  const saveRun = async (body) => {
    if (!runKey) return;
    setSaving(true);
    setError(null);
    const res = await fetch('/api/swing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ run: runKey, ...body }),
    }).catch(() => null);
    const json = res ? await res.json().catch(() => null) : null;
    if (!res?.ok) setError(json?.error || 'Could not save.');
    else await loadRun(runKey);
    setSaving(false);
  };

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
    else await Promise.all([load(), loadIntraday()]);
    setSaving(false);
  };

  const header = (
    <PageHeader
      title="Trading signals"
      subtitle="Paper trading by rules: pretend trades, no real money. Not financial advice."
    >
      {data && tab === 'swing' && version === 'v1' && (
        <button type="button" className={styles.headerButton} onClick={() => setWatching('all')}>
          <ListChecks size={16} aria-hidden="true" />
          <span>Stocks it watches</span>
        </button>
      )}
      {tab === 'swing' && version === 'v1' && (
        <SwingRulesGuide amount={data?.settings?.amount ?? 2000} />
      )}
      {runKey && runs[runKey] && (
        <>
          <button
            type="button"
            className={styles.headerButton}
            onClick={() => setRunPanel(tab === 'intraday' ? 'watch' : 'signals')}
          >
            <ListChecks size={16} aria-hidden="true" />
            <span>Stocks it watches</span>
          </button>
          <button
            type="button"
            className={styles.headerButton}
            onClick={() => setRunPanel('guide')}
            aria-label="How the rules work"
          >
            <Info size={16} aria-hidden="true" />
            <span>How it works</span>
          </button>
        </>
      )}
      {tab === 'intraday' && version === 'v1' && intraday && (
        <>
          <button
            type="button"
            className={styles.headerButton}
            onClick={() => setIntradayPanel('watch')}
          >
            <ListChecks size={16} aria-hidden="true" />
            <span>Stocks it watches</span>
          </button>
          <button
            type="button"
            className={styles.headerButton}
            onClick={() => setIntradayPanel('guide')}
            aria-label="How the rules work"
          >
            <Info size={16} aria-hidden="true" />
            <span>How it works</span>
          </button>
        </>
      )}
      {(tab === 'swing' || tab === 'intraday') && (
        <ExportMenu kind={tab} onPdf={() => setExportKind(tab)} onError={setError} />
      )}
      {exportKind && <StrategiesExport kind={exportKind} onClose={() => setExportKind(null)} />}
    </PageHeader>
  );
  // On a laptop the side menu has every kind and version, so these rows are for narrower screens
  const tabs = (
    <div className={`${styles.tabs} ${styles.narrowOnly}`}>
      <PillSwitch
        label="Kind of trading"
        value={tab}
        options={[
          ['swing', 'Swing'],
          ['intraday', 'Intraday'],
        ]}
        onChange={chooseTab}
      />
    </div>
  );
  const versions = (
    <div className={v2styles.versionRow}>
      <div className={styles.narrowOnly}>
        <PillSwitch
          label="Version"
          value={version}
          options={VERSION_LABELS[tab === 'intraday' ? 'intraday' : 'swing']}
          onChange={chooseVersion}
        />
      </div>
      {runKey && refreshing[runKey] && runs[runKey] && <Updating />}
    </div>
  );

  // Every state of the page sits beside the side menu (laptops)
  const frame = (page) => (
    <SideRailLayout
      label="Signals versions"
      groups={['swing', 'intraday'].map((kind) => ({
        heading: kind === 'swing' ? 'Swing' : 'Intraday',
        items: VERSION_LABELS[kind].map(([value, label]) => ({
          id: `${kind}-${value}`,
          label,
          short: label,
          icon: value === 'compare' ? ArrowLeftRight : null,
          href: signalsHref(kind, value),
          active: tab === kind && version === value,
          onSelect: () => chooseBoth(kind, value),
        })),
      }))}
    >
      {page}
    </SideRailLayout>
  );

  // The V2 strategies and the comparison stand on their own: V1's prices are not needed
  if (version !== 'v1') {
    return frame(
      <div className={styles.page}>
        {header}
        {tabs}
        {versions}
        {tab === 'swing' && <SameStocks />}
        {version === 'compare' ? (
          <CompareView kind={tab} />
        ) : tab === 'intraday' ? (
          <IntradayV2View
            data={runs[runKey]}
            failed={runsFailed[runKey] && !runs[runKey]}
            saving={saving}
            error={error}
            saveRun={saveRun}
            panel={runPanel}
            setPanel={setRunPanel}
          />
        ) : (
          <SwingV2View
            key={runKey}
            data={runs[runKey]}
            failed={runsFailed[runKey] && !runs[runKey]}
            saving={saving}
            error={error}
            saveRun={saveRun}
            panel={runPanel}
            setPanel={setRunPanel}
          />
        )}
      </div>
    );
  }

  // Intraday V1 has its own prices and settings: it never waits for the swing lists' 10 years
  if (tab === 'intraday') {
    return frame(
      <div className={styles.page}>
        {header}
        {tabs}
        {versions}
        <IntradayView
          data={intraday}
          failed={intradayFailed && !intraday}
          settings={intraday?.settings ?? data?.settings}
          saving={saving}
          error={error}
          save={save}
          panel={intradayPanel}
          setPanel={setIntradayPanel}
        />
      </div>
    );
  }

  if (failed && !data) {
    return frame(
      <div className={styles.page}>
        {header}
        {tabs}
        {versions}
        <p className={styles.note}>The signals could not be loaded just now. Try again shortly.</p>
      </div>
    );
  }
  if (!data) {
    return frame(
      <div className={styles.page}>
        {header}
        {tabs}
        {versions}
        <SameStocks />
        <Loading text="Loading today’s trades and prices…" />
      </div>
    );
  }

  const { settings, estimates, strategies, holdPct, rules } = data;
  const started = Boolean(settings.start);
  const keys = Object.keys(strategies);
  const asOf = strategies[keys[0]]?.asOf;
  const elapsed = tradingDaysBetween(settings.startDay ?? settings.start, asOf);

  return frame(
    <div className={styles.page}>
      {header}
      {tabs}
      {versions}
      <SameStocks />
      <Modal open={confirmStop} onClose={() => setConfirmStop(false)} title="Stop paper trading?">
        <div className={styles.confirm}>
          <p>
            Both lists stop, and their paper trades since{' '}
            {longDay(settings.startDay ?? settings.start)} are cleared. You can start again from any
            day after.
          </p>
          <div className={styles.confirmActions}>
            <Button onClick={() => setConfirmStop(false)}>Keep going</Button>
            <Button
              variant="danger"
              disabled={saving}
              onClick={async () => {
                setConfirmStop(false);
                await save({ action: 'stop' });
              }}
            >
              Stop and clear
            </Button>
          </div>
        </div>
      </Modal>
      <PlanSheet
        open={Boolean(watching)}
        closeLabel="Close"
        panelClassName={watching === 'all' ? styles.sheetBoth : ''}
        onClose={() => setWatching(null)}
        title={
          watching && watching !== 'all'
            ? `${strategies[watching].label} risk: stocks it watches · at the ${day(asOf)} close`
            : `Stocks it watches · at the ${day(asOf)} close`
        }
        wide
      >
        <div className={watching === 'all' ? styles.watchGrid : undefined}>
          {(watching === 'all' ? keys : keys.filter((k) => k === watching)).map((key) => (
            <section key={key}>
              {watching === 'all' && (
                <h3 className={styles.watchTitle}>
                  <span className={`${styles.dot} ${styles[`dot_${key}`]}`} aria-hidden="true" />
                  {strategies[key].label} risk{' '}
                  <span className={styles.muted}>· {strategies[key].description}</span>
                </h3>
              )}
              <WatchList strategy={strategies[key]} trendDays={rules.trendDays} />
            </section>
          ))}
        </div>
      </PlanSheet>

      {!started ? (
        <Card
          title="Start paper trading"
          actions={
            <Button variant="primary" onClick={() => save({ action: 'start' })} disabled={saving}>
              Start
            </Button>
          }
        >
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
          {error && <p className={styles.error}>{error}</p>}
        </Card>
      ) : (
        <div className={styles.controls}>
          <span className={styles.since}>
            Since {longDay(settings.startDay ?? settings.start)} · prices to {longDay(asOf)}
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
          <Button size="sm" onClick={() => setConfirmStop(true)} disabled={saving}>
            Stop
          </Button>
          {error && <p className={styles.error}>{error}</p>}
        </div>
      )}

      <div className={styles.grid}>
        {keys.map((key) => {
          const s = strategies[key];
          const est = estimates?.[key];
          const sum = s.summary;
          const expectedPct =
            est?.perYearPct != null
              ? ((1 + est.perYearPct / 100) ** (elapsed / TRADING_DAYS) - 1) * 100
              : null;
          return (
            <Card
              key={key}
              title={`${s.label} risk`}
              subtitle={s.description}
              className={styles[`accent_${key}`]}
            >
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
                  <InterestSplit sum={sum} amount={settings.amount} cashRate={rules.cashRate} />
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
                <p className={styles.note}>Starts recording when you press Start.</p>
              )}
              <p className={styles.estimate}>
                {est ? (
                  <>
                    10-year estimate (since {longDay(est.since)}): {pct(est.perYearPct)} a year,
                    right {pct(est.rightPct, { signed: false, digits: 0 })} of {est.trades} trades,
                    deepest fall {pct(est.worstDropPct)}.
                  </>
                ) : (
                  'Working out the 10-year estimate…'
                )}
              </p>
              <WatchButton strategy={s} onOpen={() => setWatching(key)} />
            </Card>
          );
        })}
      </div>

      {started && (
        <div className={styles.grid}>
          {keys.map((key) => (
            <TradeTables key={key} strategy={strategies[key]} amount={settings.amount} />
          ))}
        </div>
      )}
    </div>
  );
}

const ORDER = { bought: 0, holding: 1, full: 2, possible: 3, far: 4, trend: 5 };

/** A stock's state as a badge colour: green near a buy, blue in a trade, amber further off. */
function nextTone(w) {
  if (w.state === 'bought' || w.state === 'holding') return 'blue';
  if (w.state === 'full') return 'amber';
  if (w.state === 'possible') return w.nextPct > -0.05 ? 'emerald' : 'amber';
  return 'neutral';
}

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

/**
 * A V1 result split into its trades and the so-called interest: the rules assume money not in a
 * trade earns cashRate a year, which a trading account usually does not pay.
 */
export function InterestSplit({ sum, amount, cashRate }) {
  if (!sum || !(sum.interestPct > 0)) return null;
  const interest = (amount * sum.interestPct) / 100;
  const trades = (amount * sum.returnPct) / 100 - interest;
  return (
    <p className={`${styles.note} tabular-nums`}>
      Trades {money(trades, { signed: true })} · so-called interest{' '}
      {money(interest, { signed: true })}: V1 assumes money not in a trade earns{' '}
      {pct(cashRate * 100, { signed: false })} a year, which a trading account usually does not pay.
    </p>
  );
}

/** A button on a list's card that opens both lists' stocks, with how many are close to a buy. */
function WatchButton({ strategy, onOpen }) {
  const rows = strategy.watch ?? [];
  if (rows.length === 0) return null;
  const near = rows.filter(
    (w) => w.state === 'full' || (w.state === 'possible' && w.nextPct > -0.05),
  ).length;
  const held = rows.filter((w) => w.state === 'holding' || w.state === 'bought').length;
  const parts = [
    held ? `${held} in a trade` : null,
    near ? `${near} would buy on a flat or lower close` : null,
  ].filter(Boolean);
  return (
    <button
      type="button"
      className={`${styles.watchButton} ${styles[`watch_${strategy.key}`]} ${near ? styles.watchNear : ''}`}
      onClick={onOpen}
    >
      <ListChecks size={16} aria-hidden="true" className={styles.watchIcon} />
      <span className={styles.watchText}>
        <strong>Stocks it watches ({rows.length})</strong>
        <span className={styles.muted}>
          {parts.length
            ? parts.join(' · ')
            : `None close to a buy at the ${day(strategy.asOf)} close`}
        </span>
      </span>
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  );
}

/**
 * The close after a day's (YYYY-MM-DD) for V1's lists, which hold New York and Toronto stocks and
 * trade on days both are open: { day, time } with time as '4:00 pm' (1:00 pm on a short day).
 */
export function nextV1Close(asOf) {
  if (!asOf) return null;
  let d = dayAfter(asOf);
  for (let k = 0; k < 10; k += 1) {
    const us = marketHoursOn('us', d);
    const ca = marketHoursOn('canada', d);
    if (us && ca) {
      const m = Math.min(us.closes, ca.closes);
      return {
        day: d,
        time: `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(m % 60).padStart(2, '0')} pm`,
      };
    }
    d = dayAfter(d);
  }
  return null;
}

/** Every stock of a list at the latest close, with what it needs for a buy at the next one. */
function WatchList({ strategy, trendDays }) {
  const rows = [...(strategy.watch ?? [])].sort(
    (a, b) => ORDER[a.state] - ORDER[b.state] || (b.nextPct ?? 0) - (a.nextPct ?? 0),
  );
  if (rows.length === 0) return null;
  const next = nextV1Close(strategy.asOf);
  return (
    <div className={styles.watch}>
      <table className={`${styles.table} ${styles.watchTable} tabular-nums`}>
        <thead>
          <tr>
            <th scope="col">Stock</th>
            <th scope="col" className={styles.num}>
              {strategy.asOf ? `${day(strategy.asOf)} move` : 'Last move'}
            </th>
            <th scope="col">{next ? `${day(next.day)} close, ${next.time} ET` : 'Next close'}</th>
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
              <td>
                <Badge tone={nextTone(w)} className={styles.stateBadge}>
                  {nextClose(w, trendDays)}
                </Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A list's open paper trades, its closed ones (10 at a time) and its months. */
/**
 * What a V1 open trade would show at the live quote: its change to the last close, moved on to the
 * live price, as a percentage, or null without a quote. For reference only: V1 sells and counts
 * its results at the close.
 */
export function v1LiveChangePct(t, quote) {
  if (!(quote?.price > 0) || !(t?.price > 0)) return null;
  return ((1 + t.returnPct / 100) * (quote.price / t.price) - 1) * 100;
}

/**
 * An open V1 trade's Change cell. With a live quote, the live change leads (what the trade is
 * at now, for reference) and the close-based change sits under it; without one, the close leads.
 */
export function ChangeCell({ change, live, part }) {
  if (live == null) {
    return (
      <td className={`${styles.num} ${tone(change)}`}>
        {pct(change)}
        <span className={styles.under}>{money((part * change) / 100, { signed: true })}</span>
      </td>
    );
  }
  return (
    <td className={`${styles.num} ${tone(live)}`}>
      <span title="At the live quote: an estimate, for reference only">live {pct(live)}</span>
      <span className={styles.under}>{money((part * live) / 100, { signed: true })}</span>
      <span className={styles.under} title="At the last close, which V1’s sales and results use">
        close {pct(change)} · {money((part * change) / 100, { signed: true })}
      </span>
    </td>
  );
}

export function TradeTables({ strategy, amount }) {
  const [shown, setShown] = useState(PAGE);
  const part = amount / strategy.slots;
  const live = useLiveQuotes(strategy.open.map((t) => t.symbol));
  if (strategy.open.length === 0 && strategy.trades.length === 0) {
    return (
      <Card
        title={`${strategy.label} risk: trades`}
        compact
        className={styles[`accent_${strategy.key}`]}
      >
        <p className={styles.note}>
          No trades yet. Each paper buy and sell shows here after the close.
        </p>
      </Card>
    );
  }
  return (
    <Card title={`${strategy.label} risk: trades`} className={styles[`accent_${strategy.key}`]}>
      <h3 className={styles.subhead}>Open ({strategy.open.length})</h3>
      {strategy.open.length === 0 ? (
        <p className={styles.note}>None open.</p>
      ) : (
        <>
          <p className={styles.note}>
            Live is the market’s quote now, and what the trade is at it: for reference only. Close
            is the last day’s close, which V1’s sales and results use.
          </p>
          <div className={styles.tableWrap}>
            <table className={`${styles.table} tabular-nums`}>
              <thead>
                <tr>
                  <th scope="col">Stock</th>
                  <th scope="col">Bought</th>
                  <th scope="col" className={styles.num}>
                    Close / Live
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
                      {day(t.buyDate)}{' '}
                      <span className={`${styles.muted} ${styles.price}`}>
                        ${t.buyPrice.toFixed(2)}
                      </span>
                    </td>
                    <td className={styles.num}>
                      ${t.price.toFixed(2)}
                      <LiveQuote quote={live[t.symbol]} />
                    </td>
                    <ChangeCell
                      change={t.returnPct}
                      live={v1LiveChangePct(t, live[t.symbol])}
                      part={part}
                    />
                    <td className={`${styles.num} ${styles.wide}`}>{t.sellBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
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
                      <span className={`${styles.muted} ${styles.price}`}>
                        ${t.buyPrice.toFixed(2)}
                      </span>
                    </td>
                    <td>
                      {day(t.sellDate)}{' '}
                      <span className={`${styles.muted} ${styles.price}`}>
                        ${t.sellPrice.toFixed(2)}
                      </span>
                      <span className={styles.under}>
                        {t.days} day{t.days === 1 ? '' : 's'} ·{' '}
                        <span className={t.reason === 'bounce' ? styles.bounced : styles.timeUp}>
                          {t.reason === 'bounce' ? 'bounced' : 'time up'}
                        </span>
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
