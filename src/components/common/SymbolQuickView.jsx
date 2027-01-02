'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCompactViewport } from '@/lib/hooks/useCompactViewport';
import { usePageScrollLock } from '@/lib/hooks/usePageScrollLock';
import Link from 'next/link';
import { ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Eye, GitCompareArrows, X } from 'lucide-react';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { Skeleton } from '@/components/common/Skeleton';
import { CompareChart } from '@/components/common/CompareChart';
import { ComparePreview, periodsFor, previewOf } from '@/components/common/ComparePreview';
import { buildAlignedComparisonSeries } from '@/lib/market/analyseMetrics';
import { canCompare } from '@/lib/market/compareLink';
import { getInstrumentCatalogProfile } from '@/lib/market/etfCatalog';
import { profileFor } from '@/lib/market/profileFor';
import { dividendFrequency } from '@/lib/market/dividendFrequency';
import { useFundProfiles } from '@/lib/market/useFundProfiles';
import { holdingLabel, shownTicker } from '@/lib/market/holdingLabel';
import { formatCurrency, formatPercent, formatShortDate, formatSymbol } from '@/utils/format';
import analyse from '@/components/analyse/StockAnalyseClient.module.css';
import compare from './ComparePreview.module.css';
import bell from '@/components/holdings/PriceAlertButton.module.css';
import detail from '@/components/holdings/HoldingDetailClient.module.css';
import { BAR_PALETTE } from '@/lib/market/barPalette';
import styles from './SymbolQuickView.module.css';

// Rows shown in each What's inside list; the full page has them all
const INSIDE_SHOWN = 5;

const known = (value) => value !== null && value !== undefined && Number.isFinite(Number(value));
const filled = (value) =>
  value !== null && value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0);
const byWeight = (list) =>
  [...list].sort((a, b) => (Number(b.weightPct) || 0) - (Number(a.weightPct) || 0));

const STAMP = new Intl.DateTimeFormat('en-CA', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const stampOf = (value, intraday) => {
  if (!intraday) return formatShortDate(value);
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? String(value) : STAMP.format(at);
};

/**
 * What the quick view shows of one security, from the same data its full page loads: a value the
 * fund company's reader gave first, then Yahoo's live one, then the app's own list.
 */
export function quickViewOf(symbol, data) {
  const item = previewOf(symbol, data);
  const live = data?.fundamentals || {};
  const quote = data?.quote || {};
  const row = data?.fundDetails;
  // As on the full page: the app's own list, with the fund details row over it
  const base = { ...(getInstrumentCatalogProfile(symbol) || {}), ...(row?.data || {}) };
  const read = new Set(row && row.status !== 'no_reader' ? base.autoFields || [] : []);
  const fromReader = (key) => read.has(key) && filled(base[key]);
  const pick = (key, liveValue) =>
    fromReader(key) ? base[key] : filled(liveValue) ? liveValue : filled(base[key]) ? base[key] : null;

  const isFund = item.assetType === 'ETF' || filled(base.merPct) || filled(live.merPct);
  const inner = fromReader('underlyingEtfs')
    ? byWeight(base.underlyingEtfs)
    : filled(base.underlyingEtfs)
      ? byWeight(base.underlyingEtfs)
      : [];
  const top = fromReader('topHoldings')
    ? byWeight(base.topHoldings)
    : filled(live.topHoldings)
      ? live.topHoldings
      : filled(base.topHoldings)
        ? byWeight(base.topHoldings)
        : [];
  const sectors = pick('sectorAllocation', live.sectorAllocation) || [];
  const yieldPct = pick('dividendYieldPct', live.dividendYieldPct);
  return {
    ...item,
    isFund,
    merPct: known(pick('merPct', live.merPct)) ? Number(pick('merPct', live.merPct)) : null,
    // A new fund has no MER until its first full year: its management fee instead
    managementFeePct: known(base.managementFeePct) ? Number(base.managementFeePct) : null,
    dividendYieldPct: known(yieldPct) ? Number(yieldPct) : null,
    // Worked out from the latest payments, not published: said to be an estimate
    yieldEstimated: !fromReader('dividendYieldPct') && Boolean(live.dividendYieldEstimated),
    // How often it pays, as on the full page: the fund company's word first, else from its payments
    paidHowOften:
      (fromReader('dividendFrequency') && base.dividendFrequency) ||
      (dividendFrequency(data?.dividends) ?? base.dividendFrequency ?? null),
    aumLabel: pick('aumLabel', live.aumLabel),
    marketCapLabel: live.marketCapLabel || null,
    trailingPE: known(live.trailingPE) ? Number(live.trailingPE) : null,
    issuer: base.issuer || live.issuer || null,
    sector: live.sector || null,
    industry: live.industry || null,
    low52: known(quote.fiftyTwoWeekLow) ? Number(quote.fiftyTwoWeekLow) : null,
    high52: known(quote.fiftyTwoWeekHigh) ? Number(quote.fiftyTwoWeekHigh) : null,
    funds: inner.filter((h) => h?.symbol && Number(h.weightPct) > 0),
    ownTop: top.filter((h) => Number(h.weightPct) > 0),
    sectors: byWeight(sectors).filter((s) => Number(s.weightPct) > 0),
    regions: byWeight(filled(base.geographicAllocation) ? base.geographicAllocation : []).filter(
      (g) => Number(g.weightPct) > 0
    ),
    // Where the fund details row's lists were read, and when, for the note under the tabs
    source: row ? `${row.sourceLabel || 'Fund details'}, ${row.sourceDate ? formatShortDate(row.sourceDate) : 'date unknown'}` : null,
    readLists: {
      stocks: fromReader('topHoldings'),
      etfs: fromReader('underlyingEtfs'),
      allocation: fromReader('sectorAllocation') || fromReader('geographicAllocation'),
    },
  };
}

// Kept for the visit: opening the same one again shows it at once
const loaded = new Map();

function useQuickViewData(symbol, open) {
  const [state, setState] = useState({ symbol: null, data: null });
  useEffect(() => {
    if (!open || !symbol || loaded.has(symbol)) return undefined;
    let cancelled = false;
    // The same address as the full page, so the browser's kept copy serves both
    fetch(`/api/instruments/${encodeURIComponent(symbol)}?v=13&d=0`)
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null)
      .then((data) => {
        if (data) loaded.set(symbol, data);
        if (!cancelled) setState({ symbol, data: data || {} });
      });
    return () => {
      cancelled = true;
    };
  }, [symbol, open]);
  if (loaded.has(symbol)) return { data: loaded.get(symbol), loading: false };
  if (state.symbol === symbol) return { data: state.data, loading: false };
  return { data: null, loading: true };
}

/** The small button on a row that opens the quick view. */
export function QuickViewButton({ symbol, onOpen, className = '' }) {
  return (
    <button
      type="button"
      className={`${bell.bell} ${bell.bellInline} ${styles.openBtn} ${className}`}
      aria-label={`${formatSymbol(symbol)}: quick view`}
      title="Quick view"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onOpen(symbol);
      }}
    >
      <Eye size={14} aria-hidden="true" />
    </button>
  );
}

/**
 * A fund of funds' biggest stocks: each fund inside's top holdings, weighted by its share, as on
 * the full page. An estimate (each fund's top holdings only).
 */
export function lookThroughStocks(funds, profiles) {
  const stocks = new Map();
  for (const fund of funds) {
    for (const h of profileFor(profiles, fund.symbol)?.topHoldings || []) {
      const key = h?.symbol ? formatSymbol(h.symbol) : h?.name;
      if (!key || !(Number(h.weightPct) > 0)) continue;
      const part = (Number(h.weightPct) * Number(fund.weightPct)) / 100;
      const prev = stocks.get(key);
      stocks.set(key, prev ? { ...prev, weightPct: prev.weightPct + part } : { ...h, weightPct: part });
    }
  }
  return [...stocks.values()]
    .sort((a, b) => b.weightPct - a.weightPct)
    .map((h) => ({ ...h, weightPct: Number(h.weightPct.toFixed(2)) }));
}

/**
 * One holding as on the full page's What's inside: its rank, logo, ticker (or name, for a number
 * code), sector, a bar for its weight and the weight. A real ticker opens its own quick view here.
 */
function InsideRow({ row, rank, isFund, onOpen, max = null }) {
  const ticker = shownTicker(row);
  const label = holdingLabel(row);
  const weight = Number(row.weightPct) || 0;
  // Stocks are a few % each: their bars are drawn 4 times longer, as on the full page
  // Against the list's biggest when given (the ETFs that hold a stock), as on the full page
  const width = Math.min(100, Math.max(4, max ? (weight / max) * 100 : weight * (isFund ? 1 : 4)));
  const Row = ticker ? 'button' : 'div';
  return (
    <Row
      className={`${detail.underlyingRow} ${styles.insideRow} ${ticker ? styles.insideButton : ''}`}
      {...(ticker && {
        type: 'button',
        onClick: () => onOpen(ticker),
        'aria-label': `${label.title}${label.name ? `, ${label.name}` : ''}: ${weight.toFixed(2)}%. Open its quick view`,
      })}
    >
      <div className={detail.underlyingLeft}>
        <span className={`${detail.rankNum} tabular-nums`}>{rank}</span>
        {row.symbol ? (
          <InstrumentLogo
            symbol={ticker ? row.symbol : row.name}
            assetType={isFund ? 'ETF' : 'Equity'}
            securityName={row.name}
            size={28}
          />
        ) : (
          <span className={styles.noLogo} aria-hidden="true" />
        )}
        <div className={detail.underlyingMeta}>
          <div className={detail.underlyingSymbolRow}>
            <span className={detail.underlyingSymbol}>{ticker ? formatSymbol(row.symbol) : label.title}</span>
            {(row.sector || row.region) && (
              <span className={`${detail.underlyingTag} ${styles.insideTag}`}>{row.sector || row.region}</span>
            )}
          </div>
          {ticker && label.name && <span className={detail.underlyingName}>{label.name}</span>}
        </div>
      </div>
      <div className={detail.underlyingRight}>
        <div className={`${detail.weightBarTrack} ${styles.insideTrack}`} aria-hidden="true">
          <div
            className={detail.weightBarFill}
            style={{ width: `${width}%`, backgroundColor: BAR_PALETTE[(rank - 1) % BAR_PALETTE.length] }}
          />
        </div>
        <span className={`${detail.underlyingPct} ${styles.insidePct} tabular-nums`}>{weight.toFixed(2)}%</span>
        {ticker ? (
          <ChevronRight size={14} className={detail.rowChevron} aria-hidden="true" />
        ) : (
          <span className={styles.noChevron} aria-hidden="true" />
        )}
      </div>
    </Row>
  );
}

// Where an ETF is listed, for the All / US / Canada tabs (as on the full page)
const isCanadianListing = (fund) => /\.(TO|NE|V)$/i.test(fund);
const LISTINGS = [
  ['all', 'All'],
  ['us', 'US'],
  ['canada', 'Canada'],
];

/**
 * A stock's "ETFs that hold it", smaller: the same list as its full page (the same address, so
 * the browser's kept copy serves both), the top 5 by the stock's share of each. An ETF opens its
 * own quick view here.
 */
function HeldByList({ symbol, onOpen }) {
  const [state, setState] = useState({ symbol: null, data: null });
  const [listing, setListing] = useState('all');
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/instruments/${encodeURIComponent(symbol)}/held-by?v=3`)
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null)
      .then((data) => {
        if (!cancelled) setState({ symbol, data });
      });
    return () => {
      cancelled = true;
    };
  }, [symbol]);
  const loading = state.symbol !== symbol;
  const all = (!loading && state.data?.funds) || [];
  const counts = { all: all.length, canada: all.filter((r) => isCanadianListing(r.fund)).length };
  counts.us = counts.all - counts.canada;
  const funds =
    listing === 'all' ? all : all.filter((r) => isCanadianListing(r.fund) === (listing === 'canada'));
  const shownSymbol = formatSymbol(symbol);
  return (
    <section className={compare.detailsCard} aria-label={`ETFs that hold ${shownSymbol}`}>
      <div className={styles.insideHead}>
        <h4 className={compare.chartTitle}>
          ETFs that hold {shownSymbol}
          {all.length > 0 && ` (${all.length})`}
        </h4>
        {all.length > 0 && counts.us > 0 && counts.canada > 0 && (
          <div className={detail.segmentGroup} role="tablist" aria-label="Where the ETFs are listed">
            {LISTINGS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={listing === key}
                className={`${detail.segmentBtn} ${listing === key ? detail.segmentBtnActive : ''}`}
                onClick={() => setListing(key)}
              >
                {label} {counts[key]}
              </button>
            ))}
          </div>
        )}
      </div>
      {loading ? (
        <p className={`${detail.note} ${styles.insideNote}`} role="status">
          Looking through major ETFs… the first look each day can take up to a minute.
        </p>
      ) : !state.data ? (
        <p className={`${detail.note} ${styles.insideNote}`}>The ETFs that hold it could not be read just now.</p>
      ) : all.length === 0 ? (
        <p className={`${detail.note} ${styles.insideNote}`}>
          None of the {state.data.checked} major ETFs checked hold {shownSymbol}.
        </p>
      ) : (
        <>
          <p className={`${detail.note} ${styles.insideNote}`}>Its share of each ETF, biggest first.</p>
          <div className={styles.insideRows}>
            {funds.slice(0, INSIDE_SHOWN).map((r, i) => (
              <InsideRow
                key={r.fund}
                row={{ symbol: r.fund, name: r.name, weightPct: r.weightPct }}
                rank={i + 1}
                isFund
                max={funds[0]?.weightPct || 1}
                onOpen={onOpen}
              />
            ))}
          </div>
          {funds.length > INSIDE_SHOWN && (
            <p className={styles.more}>and {funds.length - INSIDE_SHOWN} more on the full page</p>
          )}
        </>
      )}
    </section>
  );
}

/** One figure; left out when there is none, so only what is known shows. */
function Fact({ label, children, note }) {
  if (children === null || children === undefined || children === '') return null;
  return (
    // The whole of it on hover, where a small tile cuts it short
    <div
      className={styles.fact}
      title={[children, note].filter((part) => typeof part === 'string').join(' · ') || undefined}
    >
      <dt>{label}</dt>
      <dd className="tabular-nums">
        {children}
        {note && <span className={styles.factNote}>{note}</span>}
      </dd>
    </div>
  );
}

/**
 * A look at one security without leaving the list: its chart and price on one side, its main
 * figures and what it holds on the other, in a panel from the right (from the bottom on a phone).
 * `position` is the caller's own line on what is held, already masked when balances are hidden.
 * `previous` and `next` step to the rows around it without closing.
 */
export function SymbolQuickView({
  open,
  symbol: rootSymbol,
  href: rootHref,
  onClose,
  position: rootPosition = null,
  // The rows above and below in the list it was opened from: { symbol, open } or null
  previous = null,
  next = null,
  // The page's compare picks (useCompareSelect): Add to compare puts this one among them
  compareSelect = null,
  // Beside the list on a wide laptop, in place of over the page: the page still scrolls, and
  // another row's quick view shows here in its place
  docked = false,
  // Docked, the page keeps compare beside the list: it opens the picks side by side through
  // these, and hears which symbol shows here (a fund opened inside too)
  comparing: comparingProp,
  onComparingChange,
  onShowing,
}) {
  // A fund inside, opened from the list, shows here in its place; Back goes up again. The trail
  // belongs to the row it was opened from, so another row starts at its own.
  const [trail, setTrail] = useState({ root: null, symbols: [] });
  const opened = trail.root === rootSymbol ? trail.symbols : [];
  const symbol = opened.at(-1) || rootSymbol;
  const atRoot = opened.length === 0;
  const href = atRoot ? rootHref : `/positions/${encodeURIComponent(symbol)}`;
  const position = atRoot ? rootPosition : null;
  const openInside = (next) => {
    setTrail({ root: rootSymbol, symbols: [...opened, next] });
    setHover(null);
  };
  const goBack = () => {
    setTrail({ root: rootSymbol, symbols: opened.slice(0, -1) });
    setHover(null);
  };
  const { data, loading } = useQuickViewData(symbol, open);
  const item = quickViewOf(symbol || '', data);
  // Its own top stocks; a fund of funds lists only funds there, so theirs are looked through to
  const fundBares = new Set(item.funds.map((f) => formatSymbol(f.symbol)));
  const topIsFunds =
    item.ownTop.length > 0 && item.ownTop.every((h) => h?.symbol && fundBares.has(formatSymbol(h.symbol)));
  const lookThrough = item.funds.length > 0 && (item.ownTop.length === 0 || topIsFunds);
  const innerProfiles = useFundProfiles(lookThrough ? item.funds.map((f) => f.symbol) : []);
  const stocks = lookThrough
    ? { list: lookThroughStocks(item.funds, innerProfiles), estimated: true }
    : { list: item.ownTop, estimated: false };
  const [period, setPeriod] = useState('1Y');
  const [hover, setHover] = useState(null);
  // The What's inside tab; the first one it has unless another was picked
  const [tab, setTab] = useState('stocks');
  // The compare picks side by side, opened from here; closing it comes back to this panel
  const [ownComparing, setOwnComparing] = useState(false);
  const comparing = comparingProp ?? ownComparing;
  const setComparing = onComparingChange ?? setOwnComparing;
  // Compare and the full page: in the header from a tablet up, at the bottom on a phone (in
  // reach of a thumb, and its header is full)
  const phone = useCompactViewport(719);

  // While it is open the page under it stops scrolling; only the panel scrolls
  usePageScrollLock(open && !docked);

  useEffect(() => {
    onShowing?.(open ? symbol : null);
  }, [open, symbol, onShowing]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape' && !comparing) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, comparing]);

  if (!open || !symbol || typeof document === 'undefined') return null;

  if (comparing && compareSelect?.picked.length >= 2) {
    return (
      <ComparePreview
        open
        symbols={compareSelect.picked}
        // Back to this panel; ✕ closes both
        onBack={() => setComparing(false)}
        onClose={() => {
          setComparing(false);
          onClose();
        }}
        initialPeriod={period}
        onRemove={(ticker) => {
          // Down to one: back to this panel, and adding again doesn't jump straight into Compare
          if (compareSelect.picked.length <= 2) setComparing(false);
          compareSelect.toggle(ticker);
        }}
      />
    );
  }

  const periods = periodsFor([item]);
  const shown = periods.some((r) => r.value === period)
    ? period
    : periods.filter((r) => r.days).at(-1)?.value || '1Y';
  const comparison = buildAlignedComparisonSeries([item], shown);
  const line = comparison.series[0];
  const point = line?.points[hover ?? line.points.length - 1];
  const up = (line?.returnPct ?? 0) >= 0;
  const colors = { [item.symbol]: up ? 'var(--accent-emerald-bright)' : 'var(--accent-red)' };
  const money = (value) => (known(value) ? formatCurrency(value, item.currency) : null);
  // A stock always says its yield (None when it pays none); a fund may have nothing known yet
  const hasFacts =
    !item.isFund ||
    [item.merPct, item.managementFeePct, item.dividendYieldPct, item.aumLabel, item.issuer].some(filled);
  const funds = item.funds;
  // Under the yield: how often it pays, and that it is an estimate when worked out
  const yieldNote =
    item.dividendYieldPct !== null
      ? [
          item.paidHowOften && `Paid ${String(item.paidHowOften).toLowerCase()}`,
          item.yieldEstimated && 'Estimate, from its latest payments',
        ]
          .filter(Boolean)
          .join(' · ') || null
      : null;
  const tabs = [
    ...(stocks.list.length > 0 ? [{ key: 'stocks', label: 'Top stocks' }] : []),
    ...(funds.length > 0 ? [{ key: 'etfs', label: 'ETFs' }] : []),
    ...(item.sectors.length > 0 || item.regions.length > 0
      ? [
          {
            key: 'allocation',
            label:
              item.sectors.length > 0 && item.regions.length > 0
                ? 'Sectors & regions'
                : item.sectors.length > 0
                  ? 'Sectors'
                  : 'Regions',
          },
        ]
      : []),
  ];
  const activeTab = tabs.some((t) => t.key === tab) ? tab : tabs[0]?.key || null;
  const tabNote =
    activeTab === 'stocks' && stocks.estimated
      ? 'Estimate: the top holdings of each fund inside, weighted by its share.'
      : item.source && item.readLists[activeTab]
        ? `From ${item.source}.`
        : null;
  // Where today's price sits between the year's low and high
  const yearSpot =
    item.low52 !== null && item.high52 !== null && item.price !== null && item.high52 > item.low52
      ? Math.min(100, Math.max(0, ((item.price - item.low52) / (item.high52 - item.low52)) * 100))
      : null;

  // Add to compare, Compare (two or more picked) and the full page; `compact`: shorter words, for
  // the header
  const actions = (compact) => (
    <>
            {compareSelect && !docked && canCompare(symbol) && (() => {
              const added = compareSelect.isPicked(symbol);
              const full = !added && compareSelect.full;
              return (
                <button
                  type="button"
                  className={`${styles.footBtn} ${added ? styles.footOn : ''}`}
                  aria-pressed={added}
                  aria-label={
                    added
                      ? `Added to compare (${compareSelect.picked.length})`
                      : full
                        ? 'Compare is full'
                        : 'Add to compare'
                  }
                  disabled={full}
                  title={
                    full
                      ? 'Five are picked already, the most compared at once'
                      : added
                        ? 'Take it out of the compare picks'
                        : 'Add it to the compare picks; Compare at the bottom of the list shows them side by side'
                  }
                  onClick={() => {
                    if (!compareSelect.selecting) compareSelect.start();
                    compareSelect.toggle(symbol);
                  }}
                >
                  {added ? <Check size={16} aria-hidden="true" /> : <GitCompareArrows size={16} aria-hidden="true" />}
                  {added
                    ? compact
                      ? `Added (${compareSelect.picked.length})`
                      : `Added to compare (${compareSelect.picked.length})`
                    : full
                      ? compact
                        ? 'Full'
                        : 'Compare is full'
                      : compact
                        ? 'Compare'
                        : 'Add to compare'}
                </button>
              );
            })()}
            {/* Two or more picked: side by side right here */}
            {compareSelect?.picked.length >= 2 && !docked && (
              <button
                type="button"
                className={`${styles.footBtn} ${styles.footMain}`}
                onClick={() => setComparing(true)}
              >
                Compare {compareSelect.picked.length}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            )}
            <Link
              href={href}
              className={`${styles.footBtn} ${compareSelect?.picked.length >= 2 && !docked ? '' : styles.footMain}`}
              onClick={onClose}
              aria-label="Open full page"
            >
              {compact ? 'Full page' : 'Open full page'}
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
    </>
  );

  const content = (
      <>
        <div className={`${compare.header} ${styles.header}`}>
          <div className={styles.who}>
            {!atRoot && (
              <button
                type="button"
                className={compare.close}
                onClick={goBack}
                aria-label={`Back to ${formatSymbol(opened.at(-2) || rootSymbol)}`}
                title={`Back to ${formatSymbol(opened.at(-2) || rootSymbol)}`}
              >
                <ChevronLeft size={16} />
              </button>
            )}
            <InstrumentLogo
              symbol={symbol}
              assetType={item.assetType}
              securityName={item.name}
              size={36}
            />
            <div className={styles.whoText}>
              <h3 className={compare.title}>{item.displaySymbol}</h3>
              {item.name && <span className={styles.name}>{item.name}</span>}
            </div>
          </div>
          {/* A phone scrolls the chart away: the price stays here in sight */}
          {!loading && item.price !== null && (
            <div className={`${styles.headPrice} tabular-nums`}>
              <strong>{money(item.price)}</strong>
              {item.dayChangePct !== null && (
                <span className={item.dayChangePct < 0 ? compare.down : compare.up}>
                  {formatPercent(item.dayChangePct, { signed: true, decimals: 2 })}
                </span>
              )}
            </div>
          )}
          <div className={styles.headButtons}>
            {href && !phone && <div className={styles.headActions}>{actions(true)}</div>}
            {(previous || next) && (
              <>
                <button
                  type="button"
                  className={`${compare.close} ${styles.stepBtn}`}
                  onClick={() => previous?.open()}
                  disabled={!previous}
                  aria-label={previous ? `Previous: ${formatSymbol(previous.symbol)}` : 'No previous one'}
                  title={previous ? `Previous: ${formatSymbol(previous.symbol)}` : undefined}
                >
                  <ChevronUp size={16} />
                  {previous && <span className={styles.stepName}>{formatSymbol(previous.symbol)}</span>}
                </button>
                <button
                  type="button"
                  className={`${compare.close} ${styles.stepBtn}`}
                  onClick={() => next?.open()}
                  disabled={!next}
                  aria-label={next ? `Next: ${formatSymbol(next.symbol)}` : 'No next one'}
                  title={next ? `Next: ${formatSymbol(next.symbol)}` : undefined}
                >
                  <ChevronDown size={16} />
                  {next && <span className={styles.stepName}>{formatSymbol(next.symbol)}</span>}
                </button>
              </>
            )}
            <button type="button" className={compare.close} onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className={`${compare.body} ${styles.body}`}>
          <section className={compare.chartCard} aria-label="Price">
            <div className={styles.priceLine}>
              {loading ? (
                <Skeleton width="140px" height="28px" />
              ) : (
                <>
                  <span className={`${styles.price} tabular-nums`}>
                    {money(item.price) ?? '—'} <small>{item.price !== null ? item.currency : ''}</small>
                  </span>
                  {item.dayChangePct !== null && (
                    <span
                      className={`${styles.day} tabular-nums ${item.dayChangePct < 0 ? compare.down : compare.up}`}
                    >
                      {formatPercent(item.dayChangePct, { signed: true, decimals: 2 })} today
                    </span>
                  )}
                </>
              )}
            </div>
            <div className={styles.chartHead}>
              <p className={`${analyse.note} ${styles.pointLine} tabular-nums`}>
                {point
                  ? `${hover !== null ? stampOf(comparison.dates[hover], comparison.isIntraday) : shown} · `
                  : ''}
                {/* Pointed at: that day's price too */}
                {point && hover !== null && known(point.close) && (
                  <strong className={styles.hoverPrice}>{money(point.close)} · </strong>
                )}
                {point && (
                  <span className={point.pctReturn < 0 ? compare.down : compare.up}>
                    {formatPercent(point.pctReturn, { signed: true, decimals: 2 })}
                  </span>
                )}
              </p>
              {periods.length > 1 && (
                <div className={`${analyse.rangeRow} ${styles.ranges}`} role="group" aria-label="Chart period">
                  {periods.map((range) => (
                    <button
                      key={range.value}
                      type="button"
                      aria-pressed={shown === range.value}
                      className={`${analyse.rangeBtn} ${shown === range.value ? analyse.rangeBtnActive : ''}`}
                      onClick={() => {
                        setPeriod(range.value);
                        setHover(null);
                      }}
                    >
                      {range.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {line ? (
              <CompareChart
                comparison={comparison}
                colors={colors}
                longPeriod={!['1D', '1M', '3M', '6M', '1Y'].includes(shown)}
                intraday={Boolean(comparison.isIntraday)}
                hover={hover}
                onHover={setHover}
                area
                description={`${item.displaySymbol} return over ${shown}`}
              />
            ) : (
              <p className={compare.chartNote}>
                {loading ? 'Loading prices…' : 'No price history to chart right now.'}
              </p>
            )}
            {yearSpot !== null && (
              <div className={styles.yearRange}>
                <span className={styles.label}>52-week range</span>
                <div className={styles.rangeBar} aria-hidden="true">
                  <span className={styles.rangeDot} style={{ left: `${yearSpot}%` }} />
                </div>
                <div className={`${styles.rangeEnds} tabular-nums`}>
                  <span>{money(item.low52)}</span>
                  <span>{money(item.high52)}</span>
                </div>
              </div>
            )}
          </section>

          <div className={styles.side}>
            {/* The main figures: small tiles in one row, no heading */}
            {(loading || hasFacts) && (
            <section className={styles.factStrip} aria-label="Key facts">
              {loading ? (
                <div className={styles.facts}>
                  {[0, 1, 2, 3].map((n) => (
                    <Skeleton key={n} width="100%" height="52px" />
                  ))}
                </div>
              ) : (
                <dl className={styles.facts}>
                  {item.isFund ? (
                    <>
                      {item.merPct === null && item.managementFeePct !== null ? (
                        <Fact label="Management fee" note="MER comes after its first full year">
                          {`${item.managementFeePct.toFixed(2)}%`}
                        </Fact>
                      ) : (
                        <Fact label="Yearly fee (MER)">
                          {item.merPct !== null ? `${item.merPct.toFixed(2)}%` : null}
                        </Fact>
                      )}
                      <Fact
                        label="Dividend yield"
                        note={yieldNote}
                      >
                        {item.dividendYieldPct !== null
                          ? `${item.yieldEstimated ? '~' : ''}${item.dividendYieldPct.toFixed(2)}%`
                          : null}
                      </Fact>
                      <Fact label="Fund size">{item.aumLabel}</Fact>
                      <Fact label="Fund company">{item.issuer}</Fact>
                    </>
                  ) : (
                    <>
                      <Fact label="Market cap">{item.marketCapLabel}</Fact>
                      <Fact label="P/E">{item.trailingPE !== null ? item.trailingPE.toFixed(1) : null}</Fact>
                      <Fact
                        label="Dividend yield"
                        note={yieldNote}
                      >
                        {item.dividendYieldPct !== null
                          ? `${item.yieldEstimated ? '~' : ''}${item.dividendYieldPct.toFixed(2)}%`
                          : 'None'}
                      </Fact>
                      {/* The industry under it, small, so the tile stays short */}
                      <Fact label="Sector" note={item.sector ? item.industry : null}>
                        {item.sector}
                      </Fact>
                    </>
                  )}
                </dl>
              )}
            </section>
            )}

            {position && (
              <section className={compare.detailsCard} aria-label="Your position">
                <h4 className={compare.chartTitle}>Your position</h4>
                <dl className={styles.facts}>
                  {position.map(([label, value]) => (
                    <Fact key={label} label={label}>
                      {value}
                    </Fact>
                  ))}
                </dl>
              </section>
            )}

            {!loading && item.isFund && tabs.length > 0 && (
              <section className={compare.detailsCard} aria-label="What’s inside">
                <div className={styles.insideHead}>
                  <h4 className={compare.chartTitle}>What’s inside</h4>
                  {tabs.length > 1 && (
                    <div className={detail.segmentGroup} role="tablist" aria-label="What’s inside view">
                      {tabs.map((t) => (
                        <button
                          key={t.key}
                          type="button"
                          role="tab"
                          aria-selected={activeTab === t.key}
                          className={`${detail.segmentBtn} ${activeTab === t.key ? detail.segmentBtnActive : ''}`}
                          onClick={() => setTab(t.key)}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {tabNote && <p className={`${detail.note} ${styles.insideNote}`}>{tabNote}</p>}
                {(activeTab === 'stocks' || activeTab === 'etfs') && (
                  <>
                    <div className={styles.insideRows}>
                      {(activeTab === 'stocks' ? stocks.list : funds).slice(0, INSIDE_SHOWN).map((h, i) => (
                        <InsideRow
                          key={`${h.symbol}-${h.name}`}
                          row={h}
                          rank={i + 1}
                          isFund={activeTab === 'etfs'}
                          onOpen={openInside}
                        />
                      ))}
                    </div>
                    {(activeTab === 'stocks' ? stocks.list : funds).length > INSIDE_SHOWN && (
                      <p className={styles.more}>
                        and {(activeTab === 'stocks' ? stocks.list : funds).length - INSIDE_SHOWN} more on
                        the full page
                      </p>
                    )}
                  </>
                )}
                {activeTab === 'allocation' && (
                  <div className={styles.allocCols}>
                    {[
                      ['Sectors', item.sectors],
                      ['Regions', item.regions],
                    ]
                      .filter(([, list]) => list.length > 0)
                      .map(([title, list], n) => (
                        <div key={title}>
                          <h5 className={styles.subTitle}>{title}</h5>
                          <div className={detail.allocList}>
                            {list.slice(0, INSIDE_SHOWN).map((g, i) => (
                              <div key={g.name} className={detail.allocRow}>
                                <div className={detail.allocLabelRow}>
                                  <span className={detail.allocName}>{g.name}</span>
                                  <span className={`${detail.allocPct} tabular-nums`}>
                                    {Number(g.weightPct).toFixed(1)}%
                                  </span>
                                </div>
                                <div className={detail.allocTrack}>
                                  <div
                                    className={detail.allocFill}
                                    style={{
                                      width: `${Math.min(100, Number(g.weightPct))}%`,
                                      backgroundColor: BAR_PALETTE[(i + n * 2) % BAR_PALETTE.length],
                                    }}
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </section>
            )}

            {/* A stock: the ETFs that hold it, in place of a description */}
            {!loading && !item.isFund && item.assetType !== 'Crypto' && (
              <HeldByList key={symbol} symbol={symbol} onOpen={openInside} />
            )}
          </div>
        </div>

        {href && phone && <div className={`${compare.footer} ${styles.footer}`}>{actions(false)}</div>}
      </>
  );

  if (docked) {
    return (
      <aside className={styles.dock} aria-label={`${formatSymbol(symbol)} quick view`}>
        {content}
      </aside>
    );
  }
  return createPortal(
    <div
      className={compare.backdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={`${compare.sheet} ${styles.sheet}`}
        role="dialog"
        aria-modal="true"
        aria-label={`${formatSymbol(symbol)} quick view`}
      >
        {content}
      </div>
    </div>,
    document.body,
  );
}
