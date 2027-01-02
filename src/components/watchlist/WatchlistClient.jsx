'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { Briefcase, GripVertical, ListCheck, ListPlus, Search, Star, X } from 'lucide-react';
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
import { QuickViewButton, SymbolQuickView } from '@/components/common/SymbolQuickView';
import {
  PriceAlertButton,
  PriceAlertTags,
  RemoveAllAlertsButton,
} from '@/components/holdings/PriceAlertButton';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { SymbolSearchModal } from '@/components/layout/SymbolSearchModal';
import { quoteSymbolOf } from '@/lib/portfolio/dayChange';
import { mergedOrder, myListRows, nearestAlertPct } from '@/lib/portfolio/watchlist';
import { useDragOrder } from '@/lib/hooks/useDragOrder';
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
export function WatchlistClient({ holdings, fxRate = null }) {
  const { watchlist, setWatched, displayCurrency, myList, setMyList } = usePreferences();
  const usdToCad = fxRate?.rate;
  const [isSearching, setIsSearching] = useState(false);
  // Finds one already on the list, by its symbol or name
  const [query, setQuery] = useState('');
  // The one whose alert window is open stays on the Alerts list, even without an alert left
  const [alertsOpenFor, setAlertsOpenFor] = useState(null);
  const [status, setStatus] = useState(null);
  // The row whose quick view is open
  const [quickView, setQuickView] = useState(null);
  const [groupBy, pickGroup] = useStoredChoice(GROUP_KEY, GROUPS);
  // Picking from the list to compare
  const compare = useCompareSelect();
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
  const onMyListTab = groupBy === 'custom';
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

  return (
    <div className={styles.page}>
      <PageHeader
        title="Watchlist"
        subtitle="Stocks and ETFs you follow, with their price alerts"
      />

      {/* The search and the filters stay in sight while the list scrolls */}
      <div className={styles.toolbar}>
        <div>
          <SymbolSearchModal
            inline
            open={isSearching}
            onClose={() => setIsSearching(false)}
            onSelect={add}
          />
          {!isSearching && (
            <button
              type="button"
              className={styles.search}
              onClick={() => {
                setStatus(null);
                setIsSearching(true);
              }}
            >
              <Search size={16} aria-hidden="true" />
              {groupBy === 'custom' && rows.length > 0 ? 'Add to My list' : 'Add a stock or ETF'}
            </button>
          )}
          {status && !isSearching && (
            <p
              className={`${styles.status} ${status.isError ? styles.error : ''}`}
              role={status.isError ? 'alert' : 'status'}
            >
              {status.text}
            </p>
          )}
        </div>

        {rows.length > 0 && (
          <div className={styles.kindRow}>
            <label className={styles.alertsOnly}>
              <input
                type="checkbox"
                checked={view === 'alerts'}
                onChange={(e) => pickView(e.target.checked ? 'alerts' : 'all')}
              />
              Alerts ({alertCount})
            </label>
            <FilterPillDropdown
              prefix="Show:"
              ariaLabel="Show"
              value={kind}
              options={KINDS.map(([value, label]) => ({ value, label }))}
              onChange={pickKind}
              isActive={kind !== 'all'}
            />
            <FilterPillDropdown
              prefix="Portfolio:"
              ariaLabel="Portfolio"
              value={owned}
              options={OWNED.map(([value, label]) => ({ value, label }))}
              onChange={pickOwned}
              isActive={owned !== 'all'}
            />
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Star size={20} aria-hidden="true" />}
            title="Nothing here yet"
            description="Add a stock or ETF above, or tap the star beside any position."
          />
        </Card>
      ) : (
        <Card>
          <div className={styles.groupSwitch}>
            <PillSwitch label="Group by" value={groupBy} options={GROUPS} onChange={pickGroup} />
            <div className={styles.findWrap}>
              <Search size={15} className={styles.findIcon} aria-hidden="true" />
              <input
                type="search"
                aria-label="Search your watchlist"
                placeholder="Search your watchlist"
                className={styles.findInput}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <span className={styles.compareAt}>
              <CompareButton select={compare} />
            </span>
          </div>
          {inOrder.length === 0 && (
            <p className={styles.status}>
              {onMyListTab && myList.order.length === 0
                ? 'Nothing on My list yet. Use Add to My list above, or the list button on a row under Newest, then drag to set the order.'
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
                      className={`${styles.row} ${draggedIndex === index && onMyListTab ? styles.rowDragged : ''}`}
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
                        <PickMark select={compare} ticker={row.holding?.ticker || row.symbol} />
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
                              {...pickProps(compare, row.holding?.ticker || row.symbol)}
                            >
                              {formatSymbol(row.symbol)}
                            </Link>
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
                            <QuickViewButton
                              symbol={row.holding?.ticker || row.symbol}
                              onOpen={() => setQuickView(row)}
                            />
                          </span>
                          <span className={styles.name}>{row.name}</span>
                          {row.profile?.type === 'ETF' && row.profile.category && (
                            <span className={styles.kindTag}>ETF · {row.profile.category}</span>
                          )}
                        </span>
                      </div>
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
        </Card>
      )}
      <CompareBar select={compare} />
      <SymbolQuickView
        open={Boolean(quickView)}
        compareSelect={compare}
        symbol={quickView ? quickView.holding?.ticker || quickView.symbol : null}
        href={quickView?.href}
        onClose={closeQuickView}
        previous={quickAt > 0 ? quickStep(inOrder[quickAt - 1]) : null}
        next={quickAt >= 0 ? quickStep(inOrder[quickAt + 1]) : null}
      />
    </div>
  );
}
