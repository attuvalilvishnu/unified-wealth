'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import {
  BellRing,
  Briefcase,
  Clock,
  ArrowRight,
  GitCompareArrows,
  GripVertical,
  ListCheck,
  ListOrdered,
  ListPlus,
  Plus,
  Search,
  Shapes,
  Star,
  X,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import {
  CompareBar,
  CompareButton,
  PickMark,
  pickProps,
  useCompareSelect,
} from '@/components/common/CompareSelect';
import { CheaperTwinNote } from '@/components/common/CheaperTwinNote';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { PageHeader } from '@/components/common/PageHeader';
import { PillSwitch } from '@/components/common/PillSwitch';
import { SideRailLayout } from '@/components/common/SideRail';
import { QuickViewButton, SymbolQuickView } from '@/components/common/SymbolQuickView';
import {
  PriceAlertButton,
  PriceAlertTags,
  RemoveAllAlertsButton,
} from '@/components/holdings/PriceAlertButton';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { quoteSymbolOf } from '@/lib/portfolio/dayChange';
import { mergedOrder, myListRows, nearestAlertPct } from '@/lib/portfolio/watchlist';
import { useCompactViewport } from '@/lib/hooks/useCompactViewport';
import { useDragOrder } from '@/lib/hooks/useDragOrder';
import { canCompare } from '@/lib/market/compareLink';
import { useSymbolSearch } from '@/lib/market/useSymbolSearch';
import { formatCurrency, formatPercent, formatSymbol, inView } from '@/utils/format';
import { RemoveFromWatchlist } from './RemoveFromWatchlist';
import { loadQuotes, useWatchlistRows } from './useWatchlistRows';
import styles from './WatchlistClient.module.css';

const GROUP_KEY = 'uw_watchlist_group_v1';
// My list first: the member's own list, in their order
const GROUPS = [
  ['custom', 'My list'],
  ['none', 'Newest'],
  ['alert', 'Closest to alert'],
  ['sector', 'Sector'],
];
// Each tab's icon in the side menu (laptops)
const GROUP_ICONS = { custom: ListOrdered, none: Clock, alert: BellRing, sector: Shapes };
const KIND_KEY = 'uw_watchlist_kind_v1';
// Which to show, whatever the grouping
const KINDS = [
  ['all', 'All'],
  ['Stock', 'Stocks'],
  ['ETF', 'ETFs'],
];
const OWNED_KEY = 'uw_watchlist_owned_v1';
// Held or not, with either kind
const OWNED = [
  ['all', 'All'],
  ['owned', 'In your portfolio'],
  ['notOwned', 'Not in your portfolio'],
];
const VIEW_KEY = 'uw_watchlist_view_v1';
// All on the list, or only those with price alerts
const VIEWS = [['all'], ['alerts']];

// A choice kept in the browser for the next visit; on the server, the first
const choiceListeners = new Set();
function subscribeChoice(listener) {
  choiceListeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    choiceListeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}
function useStoredChoice(key, choices) {
  const value = useSyncExternalStore(
    subscribeChoice,
    () => {
      const saved = window.localStorage.getItem(key);
      return choices.some(([choice]) => choice === saved) ? saved : choices[0][0];
    },
    () => choices[0][0]
  );
  const pick = (choice) => {
    window.localStorage.setItem(key, choice);
    choiceListeners.forEach((listener) => listener());
  };
  return [value, pick];
}

/**
 * The rows in groups. My list: only those put on it, in the member's order. By sector, stocks and ETFs together, each group keeping the rows' order (the
 * last added first), the groups in the order of their newest row; not known yet, or not known at
 * all: 'Other', last. Closest to alert: one list, the nearest alert first, those without last.
 */
export function groupRows(rows, by, myList = null) {
  if (by === 'custom') return [{ name: null, rows: myListRows(rows, myList) }];
  if (by === 'none') return [{ name: null, rows }];
  if (by === 'alert') {
    const away = (row) => (row.alertPct == null ? Infinity : row.alertPct);
    return [{ name: null, rows: [...rows].sort((a, b) => away(a) - away(b)) }];
  }
  const nameOf = (row) => {
    const p = row.profile;
    if (!p) return null;
    return p.sector || (p.type === 'Crypto' ? 'Crypto' : null);
  };
  const groups = new Map();
  for (const row of rows) {
    const name = nameOf(row) || 'Other';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(row);
  }
  const list = [...groups].map(([name, grouped]) => ({ name, rows: grouped }));
  return [...list.filter((g) => g.name !== 'Other'), ...list.filter((g) => g.name === 'Other')];
}

/** The investments with a star, held or not, with their price alerts. */
/**
 * Where the price sits between the year's low and high, on tablets and laptops. Empty (still
 * taking its place, so the rows line up) when the low and high are not known.
 */
function WeekRange({ row, displayCurrency, usdToCad }) {
  const { low52: low, high52: high, price } = row;
  if (!(low > 0 && high > low && price > 0)) return <div className={styles.range} aria-hidden="true" />;
  const at = Math.min(100, Math.max(0, ((price - low) / (high - low)) * 100));
  const shown = (amount) => {
    const v = inView(amount, row.currency, displayCurrency, usdToCad);
    return formatCurrency(v.amount, v.currency);
  };
  return (
    <div
      className={`${styles.range} tabular-nums`}
      role="img"
      aria-label={`52-week range ${shown(low)} to ${shown(high)}: the price is ${Math.round(at)}% of the way up`}
    >
      <span className={styles.rangeEnd}>{shown(low)}</span>
      <span className={styles.rangeTrack}>
        <span className={styles.rangeDot} style={{ left: `${at}%` }} />
      </span>
      <span className={styles.rangeEnd}>{shown(high)}</span>
      <span className={styles.rangeCaption}>52-week range</span>
    </div>
  );
}

export function WatchlistClient({ holdings, fxRate = null }) {
  const { watchlist, setWatched, displayCurrency, myList, setMyList } = usePreferences();
  const usdToCad = fxRate?.rate;
  // The one search box: finds one already on the list, by its symbol or name, and offers
  // the stocks and funds it finds that are not on it yet
  const [query, setQuery] = useState('');
  // The one whose alert window is open stays on the Alerts list, even without an alert left
  const [alertsOpenFor, setAlertsOpenFor] = useState(null);
  const [status, setStatus] = useState(null);
  // The row whose quick view is open
  const [quickView, setQuickView] = useState(null);
  // Docked: the symbol the panel shows (a fund opened inside it too), and its side by side
  const [panelSymbol, setPanelSymbol] = useState(null);
  const [panelComparing, setPanelComparing] = useState(false);
  // A wide laptop: the quick view sits beside the list, not over it
  const wide = !useCompactViewport(1279);
  const docked = wide && Boolean(quickView);
  const [groupBy, pickGroup] = useStoredChoice(GROUP_KEY, GROUPS);
  // Picking from the list to compare
  const compare = useCompareSelect();
  // The one in the panel can be added to the compare from the strip
  const panelAddable = Boolean(panelSymbol) && canCompare(panelSymbol) && !compare.isPicked(panelSymbol);
  const [kind, pickKind] = useStoredChoice(KIND_KEY, KINDS);
  const [owned, pickOwned] = useStoredChoice(OWNED_KEY, OWNED);
  const [view, pickView] = useStoredChoice(VIEW_KEY, VIEWS);

  const rows = useWatchlistRows(holdings, { withProfiles: true }).map((row) => ({
    ...row,
    alertPct: nearestAlertPct(row.alerts, row.price),
  }));
  const alertCount = rows.filter((row) => row.alerts?.length > 0).length;
  const needle = query.trim().toLowerCase();
  // One not known yet shows only under All
  const shown = rows.filter(
    (row) =>
      (!needle ||
        [row.symbol, formatSymbol(row.symbol), row.name].some((text) =>
          text?.toLowerCase().includes(needle)
        )) &&
      (view === 'all' || row.alerts?.length > 0 || row.symbol === alertsOpenFor) &&
      (kind === 'all' || row.profile?.type === kind) &&
      (owned === 'all' || (owned === 'owned') === Boolean(row.holding))
  );
  const groups = groupRows(shown, groupBy, myList);
  // Found by the app's stock search and not on the watchlist yet, to add
  const { typed, searched, searching, results: found } = useSymbolSearch(query);
  const watched = new Set(watchlist.map((symbol) => formatSymbol(symbol).toUpperCase()));
  const isWatched = (symbol) => watched.has(formatSymbol(symbol).toUpperCase());
  const typedSymbol = typed.toUpperCase().replace(/\s+/g, '');
  const toAdd = !typed
    ? []
    : found === null
      ? // The search could not be reached: the symbol as typed
        /^[A-Z0-9.-]{1,12}$/.test(typedSymbol) && !isWatched(typedSymbol)
        ? [{ ticker: typedSymbol }]
        : []
      : found
          .filter((result) => !isWatched(result.symbol))
          .slice(0, 5)
          .map((result) => ({ ticker: result.symbol, name: result.name, exchange: result.exchange }));
  // Alerts, type and portfolio, in one Filter menu
  const filterCount = [view !== 'all', kind !== 'all', owned !== 'all'].filter(Boolean).length;
  const filterOptions = [
    { heading: 'Alerts' },
    { value: 'view:all', label: 'All', selected: view === 'all' },
    { value: 'view:alerts', label: 'With price alerts', count: alertCount, selected: view === 'alerts' },
    { heading: 'Type' },
    ...KINDS.map(([value, label]) => ({ value: `kind:${value}`, label, selected: kind === value })),
    { heading: 'Portfolio' },
    ...OWNED.map(([value, label]) => ({ value: `owned:${value}`, label, selected: owned === value })),
  ];
  const pickFilter = (choice) => {
    const [which, value] = choice.split(':');
    if (which === 'view') pickView(value);
    else if (which === 'kind') pickKind(value);
    else pickOwned(value);
  };
  const onMyListTab = groupBy === 'custom';
  // How many each tab shows: those on My list, all, those with an alert; Sector has none
  const tabCounts = {
    custom: myListRows(shown, myList).length,
    none: shown.length,
    alert: shown.filter((row) => row.alerts?.length > 0).length,
  };
  const groupTabs = GROUPS.map(([value, label]) => [value, label, tabCounts[value]]);
  const onMyList = (symbol) => myList.order.includes(symbol);
  // The quick view steps through the list in the order it shows
  const inOrder = groups.flatMap((group) => group.rows);
  const quickAt = quickView ? inOrder.findIndex((row) => row.symbol === quickView.symbol) : -1;
  const quickStep = (row) =>
    row ? { symbol: row.holding?.ticker || row.symbol, open: () => setQuickView(row) } : null;

  const closeQuickView = () => setQuickView(null);
  const showError = (text) => setStatus(text ? { text, isError: true } : null);
  // My list: saved at once; put back, with a note, when it is not saved
  const saveMyList = (order) =>
    setMyList({ order }).catch(() => showError('Could not save My list. Try again.'));
  const addToMyList = (symbol) => {
    saveMyList([symbol, ...myList.order.filter((s) => s !== symbol)]);
    setStatus({ text: `${formatSymbol(symbol)} added to My list.` });
  };
  const takeOffMyList = (symbol) => {
    saveMyList(myList.order.filter((s) => s !== symbol));
    setStatus({ text: `${formatSymbol(symbol)} taken off My list. It stays on your watchlist.` });
  };
  // Dragged into a new order (My list): a filter may hide some, which keep their places
  const shownOrder = onMyListTab ? groups[0].rows.map((row) => row.symbol) : [];
  const { draggedIndex, rowProps, handleProps } = useDragOrder(shownOrder, (next) =>
    saveMyList(mergedOrder(myList.order, shownOrder, next))
  );

  const add = async (item) => {
    const symbol = quoteSymbolOf(item) || item.ticker.toUpperCase();
    if (watchlist.includes(symbol)) {
      // On My list's tab, one already watched goes onto My list
      if (onMyListTab && !onMyList(symbol)) addToMyList(symbol);
      else setStatus({ text: `${formatSymbol(symbol)} is already on ${onMyListTab ? 'My list' : 'your list'}.` });
      return;
    }
    setStatus({ text: `Adding ${formatSymbol(symbol)}…` });
    try {
      const quote = (await loadQuotes([symbol]))[symbol];
      if (!quote && !holdings.some((holding) => quoteSymbolOf(holding) === symbol)) {
        throw new Error(
          `No live price found for ${symbol}. Check the symbol, or add .TO for one listed in Toronto.`
        );
      }
      await setWatched(symbol, true);
      // From My list's tab: watched, and on My list at the top
      if (onMyListTab) addToMyList(symbol);
      else setStatus({ text: `${formatSymbol(symbol)} added.` });
    } catch (err) {
      setStatus({ text: err?.message || 'Could not save your watchlist.', isError: true });
    }
  };
  const addFromSearch = (item) => {
    setQuery('');
    add(item);
  };

  // Under the list while searching: what can be added
  const addSection = typed ? (
    <section className={styles.addSection} aria-label="Add from search">
      <h2 className={styles.addTitle}>{onMyListTab ? 'Add to My list' : 'Add to your watchlist'}</h2>
      {toAdd.map((item) => (
        <button
          key={item.ticker}
          type="button"
          className={styles.addRow}
          aria-label={`Add ${formatSymbol(item.ticker)}`}
          onClick={() => addFromSearch(item)}
        >
          <InstrumentLogo symbol={item.ticker} securityName={item.name} size={28} />
          <span className={styles.names}>
            <span className={styles.addSymbol}>{formatSymbol(item.ticker)}</span>
            <span className={styles.name}>{item.name || 'Use this symbol'}</span>
          </span>
          {item.exchange && <span className={styles.addExchange}>{item.exchange}</span>}
          <span className={styles.addGo}>
            <Plus size={14} aria-hidden="true" />
            Add
          </span>
        </button>
      ))}
      {searching && toAdd.length === 0 && (
        <p className={styles.status} role="status">Searching stocks and funds…</p>
      )}
      {searched && toAdd.length === 0 && (
        <p className={styles.status} role="status">
          {found === null
            ? 'The stock search is not reachable right now. Type the full symbol to add it.'
            : `No other stock or fund found for “${typed}”.`}
        </p>
      )}
    </section>
  ) : null;

  return (
    // Laptops: the tabs on the app's side menu; narrower screens keep them over the list
    <SideRailLayout
      label="Watchlist views"
      groups={[
        {
          items: groupTabs.map(([value, label, count]) => ({
            id: value,
            label,
            icon: GROUP_ICONS[value],
            href: '/watchlist',
            count,
            active: groupBy === value,
            onSelect: () => pickGroup(value),
          })),
        },
      ]}
    >
    {/* A wide laptop with a quick view open: the page in two columns, the panel on the right
        from the top, so it has the window's full height */}
    <div className={`${styles.page} ${docked ? styles.split : ''}`}>
      <div className={styles.main}>
      {/* With the quick view docked, the title and the search step aside for the list; the
          search stays while something is typed in it */}
      {!docked && (
        <PageHeader
          title="Watchlist"
          subtitle="Stocks and ETFs you follow, with their price alerts"
        />
      )}

      {/* The search stays in sight while the list scrolls */}
      <div className={`${styles.toolbar} ${docked && !query && !status?.isError ? styles.toolbarHidden : ''}`}>
        <div>
          <form
            role="search"
            hidden={docked && !query}
            className={styles.search}
            onSubmit={(event) => {
              event.preventDefault();
              // Enter: nothing on the list matches, so the first one found is added
              if (inOrder.length === 0 && toAdd.length > 0) addFromSearch(toAdd[0]);
            }}
          >
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              className={styles.searchInput}
              aria-label="Search your list, or add a stock or ETF"
              placeholder="Search your list, or add a stock or ETF"
              value={query}
              onChange={(event) => {
                setStatus(null);
                setQuery(event.target.value);
              }}
            />
            {query && (
              <button
                type="button"
                className={styles.searchClear}
                aria-label="Clear search"
                onClick={() => setQuery('')}
              >
                <X size={15} aria-hidden="true" />
              </button>
            )}
          </form>
          {status && (!docked || status.isError) && (
            <p
              className={`${styles.status} ${status.isError ? styles.error : ''}`}
              role={status.isError ? 'alert' : 'status'}
            >
              {status.text}
            </p>
          )}
        </div>
      </div>

      <div className={styles.listSide}>
      {rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Star size={20} aria-hidden="true" />}
            title="Nothing here yet"
            description="Search for a stock or ETF above to add it, or tap the star beside any position."
          />
          {addSection}
        </Card>
      ) : (
        <Card>
          <div className={styles.groupSwitch}>
            {/* On a phone the tabs scroll sideways, in place of running off the edge */}
            <div className={styles.tabsScroll}>
              <PillSwitch label="Group by" value={groupBy} options={groupTabs} onChange={pickGroup} />
            </div>
            <span className={styles.compareAt}>
              <FilterPillDropdown
                label={filterCount > 0 ? `Filter · ${filterCount}` : 'Filter'}
                ariaLabel="Filter"
                keepOpen
                value={null}
                options={filterOptions}
                onChange={pickFilter}
                isActive={filterCount > 0}
              />
              {/* Docked, the one in the panel is added here (a fund opened inside it too), and
                  the strip below lists and clears the picks */}
              {!docked && <CompareButton select={compare} />}
              {docked && panelAddable && (
                <Button
                  size="sm"
                  pill
                  disabled={compare.full}
                  aria-label={`Add ${formatSymbol(panelSymbol)} to compare`}
                  title={compare.full ? 'Five are picked already, the most compared at once' : undefined}
                  onClick={() => {
                    if (!compare.selecting) compare.start();
                    compare.toggle(panelSymbol);
                  }}
                >
                  <GitCompareArrows size={14} aria-hidden="true" />
                  Add {formatSymbol(panelSymbol)}
                </Button>
              )}
              {/* Docked, two or more picked: side by side, beside Filter */}
              {docked && compare.picked.length >= 2 && (
                <button type="button" className={styles.pickGo} onClick={() => setPanelComparing(true)}>
                  Compare {compare.picked.length}
                  <ArrowRight size={14} aria-hidden="true" />
                </button>
              )}
            </span>
          </div>
          {/* Docked, the picks in one place, those opened from inside the panel too: a tap shows
              one beside, ✕ takes it out */}
          {docked && compare.picked.length > 0 && (
            <div className={styles.pickStrip} role="group" aria-label="In the compare">
              <span className={styles.pickStripLabel}>Comparing</span>
              {compare.picked.map((ticker) => {
                const row = rows.find((r) => (r.holding?.ticker || r.symbol) === ticker);
                const shown = quickView && (quickView.holding?.ticker || quickView.symbol) === ticker;
                return (
                  <span key={ticker} className={`${styles.pickChip} ${shown ? styles.pickChipOn : ''}`}>
                    <button
                      type="button"
                      className={styles.pickChipName}
                      aria-label={`Show ${formatSymbol(ticker)} beside`}
                      onClick={() =>
                        setQuickView(row || { symbol: ticker, href: `/positions/${encodeURIComponent(ticker)}` })
                      }
                    >
                      {formatSymbol(ticker)}
                    </button>
                    <button
                      type="button"
                      className={styles.pickChipOff}
                      aria-label={`Take ${formatSymbol(ticker)} out of the compare`}
                      onClick={() => compare.toggle(ticker)}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </span>
                );
              })}
              <button type="button" className={styles.pickClear} onClick={compare.stop}>
                Clear
              </button>
            </div>
          )}
          {inOrder.length === 0 && (
            <p className={styles.status}>
              {onMyListTab && myList.order.length === 0
                ? 'Nothing on My list yet. Search above to add one, or use the list button on a row under Newest, then drag to set the order.'
                : view === 'alerts' && alertCount === 0
                ? 'No price alerts yet. Tap the bell on a stock to set one.'
                : needle
                  ? `Nothing on your list matches “${query.trim()}”.`
                  : 'Nothing on your list matches these filters.'}
            </p>
          )}
          {inOrder.length > 0 &&
            groups.map((group) => (
              <section
                key={group.name || 'all'}
                className={`${styles.group} ${group.name ? styles.grouped : ''}`}
                aria-label={group.name || undefined}
              >
                {group.name && (
                  <h2 className={styles.groupTitle}>
                    {group.name} <span className={styles.groupCount}>{group.rows.length}</span>
                  </h2>
                )}
                <ul
                  className={styles.list}
                  aria-label={group.name ? `Watchlist: ${group.name}` : 'Watchlist'}
                >
                  {group.rows.map((row, index) => {
                    const drag = onMyListTab ? rowProps(index) : null;
                    return (
                    <li
                      key={row.symbol}
                      className={`${styles.row} ${draggedIndex === index && onMyListTab ? styles.rowDragged : ''} ${docked && quickView?.symbol === row.symbol ? styles.rowActive : ''} ${docked ? styles.rowOpens : ''}`}
                      // Docked: a click anywhere on the row (not on its buttons) shows it beside
                      onClick={
                        docked
                          ? (event) => {
                              if (event.target.closest('button, a, input, [role="dialog"]')) return;
                              setQuickView(row);
                            }
                          : undefined
                      }
                      {...(drag && {
                        style: drag.style,
                        // Only by the handle: the rest of the row still opens the page
                        onPointerDown: (event) => {
                          if (event.target.closest('[data-drag-handle]')) drag.onPointerDown(event);
                        },
                        onPointerMove: drag.onPointerMove,
                        onPointerUp: drag.onPointerUp,
                        onPointerCancel: drag.onPointerCancel,
                      })}
                    >
                      {/* The symbol's link covers the whole of this, all but the bells beside it */}
                      <div className={styles.identity}>
                        {onMyListTab && (
                          <button
                            type="button"
                            className={styles.dragHandle}
                            aria-label={`Move ${formatSymbol(row.symbol)}: drag, or use the up and down arrow keys`}
                            title="Drag to reorder"
                            {...handleProps(index)}
                          >
                            <GripVertical size={16} aria-hidden="true" />
                          </button>
                        )}
                        {/* Its place on My list, whatever is hidden by a filter */}
                        {onMyListTab && (
                          <span className={`${styles.rank} tabular-nums`} aria-label={`Number ${myList.order.indexOf(row.symbol) + 1} on My list`}>
                            {myList.order.indexOf(row.symbol) + 1}
                          </span>
                        )}
                        {/* Docked: picks are made with Add to compare in the panel, so no circles here */}
                        {!docked && <PickMark select={compare} ticker={row.holding?.ticker || row.symbol} />}
                        <span className={styles.logo}>
                          <InstrumentLogo
                            symbol={row.holding?.ticker || row.symbol}
                            assetType={row.holding?.assetType}
                            securityName={row.name}
                            size={32}
                          />
                          {/* The mark of one held sits on the logo, to keep the row's room
                              for the symbol and the price */}
                          {row.holding && (
                            <span
                              className={styles.ownedMark}
                              role="img"
                              aria-label="In your portfolio"
                              title="In your portfolio"
                            >
                              <Briefcase size={9} aria-hidden="true" />
                            </span>
                          )}
                        </span>
                        <span className={styles.names}>
                          <span className={styles.symbolLine}>
                            <Link
                              href={row.href}
                              className={`${styles.symbol} ${styles.rowLink}`}
                              // With the quick view docked, a row shows in it in place of opening
                              // its page (picks to compare are made from the panel then)
                              {...(docked && {
                                'data-stays': '',
                                onClick: (event) => {
                                  event.preventDefault();
                                  setQuickView(row);
                                },
                                'aria-current': quickView?.symbol === row.symbol ? 'true' : undefined,
                              })}
                              {...(!docked && pickProps(compare, row.holding?.ticker || row.symbol))}
                            >
                              {formatSymbol(row.symbol)}
                            </Link>
                            {/* Docked there are no pick circles: this marks the ones in the compare, and takes one out */}
                            {docked && compare.isPicked(row.holding?.ticker || row.symbol) && (
                              <button
                                type="button"
                                className={styles.comparedMark}
                                aria-label={`${formatSymbol(row.symbol)} is in the compare: take it out`}
                                title="In the compare (tap to take it out)"
                                onClick={() => compare.toggle(row.holding?.ticker || row.symbol)}
                              >
                                <GitCompareArrows size={12} aria-hidden="true" />
                              </button>
                            )}
                            {row.price && (
                              <PriceAlertButton
                                inline
                                symbol={row.symbol}
                                currency={row.currency}
                                price={row.price}
                                usdToCad={usdToCad}
                                onOpenChange={(open) => setAlertsOpenFor(open ? row.symbol : null)}
                              />
                            )}
                            <RemoveAllAlertsButton symbol={row.symbol} onError={showError} />
                            {/* Docked, the row itself opens it: no eye */}
                            {!docked && (
                              <QuickViewButton
                                symbol={row.holding?.ticker || row.symbol}
                                onOpen={() => setQuickView(row)}
                              />
                            )}
                          </span>
                          <span className={styles.name}>{row.name}</span>
                          {row.profile?.type === 'ETF' && row.profile.category && (
                            <span className={styles.kindTag}>ETF · {row.profile.category}</span>
                          )}
                        </span>
                      </div>
                      <WeekRange row={row} displayCurrency={displayCurrency} usdToCad={usdToCad} />
                      <div className={`${styles.price} tabular-nums`}>
                        <span className={styles.now}>
                          {(() => {
                            // In its own currency; with the page in USD, a CAD one in US dollars
                            const v = inView(row.price, row.currency, displayCurrency, usdToCad);
                            return (
                              <>
                                {row.price ? formatCurrency(v.amount, v.currency) : '—'}{' '}
                                <small>{row.price ? v.currency : ''}</small>
                              </>
                            );
                          })()}
                        </span>
                        {row.dayPct !== null && (
                          <span className={styles.day}>
                            <span className={row.dayPct < 0 ? styles.down : styles.up}>
                              {formatPercent(row.dayPct, { signed: true })}
                            </span>{' '}
                            {row.day === 'Today' ? 'today' : row.day}
                          </span>
                        )}
                      </div>
                      <div className={styles.buttons}>
                        {onMyListTab ? (
                          // Off My list only: it stays on the watchlist's other tabs
                          <button
                            type="button"
                            className={styles.listBtn}
                            aria-label={`Take ${formatSymbol(row.symbol)} off My list`}
                            title="Take off My list (stays on your watchlist)"
                            onClick={() => takeOffMyList(row.symbol)}
                          >
                            <X size={15} aria-hidden="true" />
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              className={`${styles.listBtn} ${onMyList(row.symbol) ? styles.listBtnOn : ''}`}
                              aria-pressed={onMyList(row.symbol)}
                              aria-label={
                                onMyList(row.symbol)
                                  ? `${formatSymbol(row.symbol)} is on My list: take it off`
                                  : `Add ${formatSymbol(row.symbol)} to My list`
                              }
                              title={onMyList(row.symbol) ? 'On My list (tap to take off)' : 'Add to My list'}
                              onClick={() =>
                                onMyList(row.symbol) ? takeOffMyList(row.symbol) : addToMyList(row.symbol)
                              }
                            >
                              {onMyList(row.symbol) ? (
                                <ListCheck size={15} aria-hidden="true" />
                              ) : (
                                <ListPlus size={15} aria-hidden="true" />
                              )}
                            </button>
                            <RemoveFromWatchlist symbol={row.symbol} onError={showError} />
                          </>
                        )}
                      </div>
                      {row.alerts.length > 0 && (
                        <div className={styles.alerts}>
                          <PriceAlertTags alerts={row.alerts} price={row.price} usdToCad={usdToCad}>
                            {row.alertPct !== null && (
                              <span className={styles.away}>{row.alertPct.toFixed(1)}% away</span>
                            )}
                          </PriceAlertTags>
                        </div>
                      )}
                      {row.twin && (
                        <div className={styles.alerts}>
                          <CheaperTwinNote
                            twin={row.twin}
                            symbol={row.symbol}
                            held={Boolean(row.holding)}
                            currency={row.currency}
                          />
                        </div>
                      )}
                    </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          {addSection}
        </Card>
      )}
      </div>
      </div>
      <SymbolQuickView
        docked={docked}
        open={Boolean(quickView)}
        compareSelect={compare}
        comparing={docked ? panelComparing : undefined}
        onComparingChange={docked ? setPanelComparing : undefined}
        onShowing={setPanelSymbol}
        symbol={quickView ? quickView.holding?.ticker || quickView.symbol : null}
        href={quickView?.href}
        onClose={closeQuickView}
        previous={quickAt > 0 ? quickStep(inOrder[quickAt - 1]) : null}
        next={quickAt >= 0 ? quickStep(inOrder[quickAt + 1]) : null}
      />
      {/* While the panel is open, its header holds Compare; the bottom bar would cover it */}
      {!docked && <CompareBar select={compare} />}
    </div>
    </SideRailLayout>
  );
}
