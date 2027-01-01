'use client';

import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';
import { Calculator, ChartLine, ChartPie, ChevronsLeft } from 'lucide-react';
import { PillSwitch } from '@/components/common/PillSwitch';
import { CurrencySwitch } from '@/components/common/CurrencySwitch';
import { Badge } from '@/components/common/Badge';
import { CalculatorView } from '@/components/calculator/CalculatorView';
import { StockAnalyseClient } from '@/components/analyse/StockAnalyseClient';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { TargetMixCard } from '@/components/portfolio/TargetMixCard';
import { parseCompare, parseMode, parsePeriod } from '@/lib/market/compareLink';
import { buildPortfolioSummary } from '@/lib/portfolio/calculator';
import styles from './PlanClient.module.css';

export const PLAN_TABS = [
  ['plan', 'My plan'],
  ['mixes', 'Compare mixes'],
  ['securities', 'Securities'],
];
// Each one's icon on the laptop rail, all the rail shows when it is narrowed
const RAIL_ICONS = { plan: Calculator, mixes: ChartPie, securities: ChartLine };

// Whether the rail of the three is open on a laptop, kept on this device; open until closed
const RAIL_KEY = 'plan-rail';
const railListeners = new Set();
let railChosen = null; // this visit's choice, for when the device can't keep it
function subscribeRail(listener) {
  railListeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    railListeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}
function readRailOpen() {
  if (railChosen !== null) return railChosen;
  try {
    return window.localStorage.getItem(RAIL_KEY) !== 'closed';
  } catch {
    return true;
  }
}
function saveRailOpen(open) {
  railChosen = open;
  try {
    window.localStorage.setItem(RAIL_KEY, open ? 'open' : 'closed');
  } catch {
    // Private mode: railChosen keeps it for this visit
  }
  railListeners.forEach((listener) => listener());
}

/** The tab in the address (?tab=mixes); My plan when there is none or it doesn't read. */
export function planTabOf(value) {
  return PLAN_TABS.some(([id]) => id === value) ? value : 'plan';
}

/** Where a tab lives, so it can be bookmarked and shared: My plan is the page itself. */
export function planHref(tab) {
  return tab === 'plan' ? '/plan' : `/plan?tab=${tab}`;
}

/**
 * The Plan page: what the portfolio could grow to (the calculator), mixes compared, and
 * securities compared, as three tabs of one page.
 */
export function PlanClient({
  accounts = [],
  holdings = [],
  transactions = [],
  snapshots = [],
  contributionEntries = [],
  fxRate = null,
  savedPlans = {},
  savedMixes: savedMixesAtLoad = [],
  isSample = false,
}) {
  const params = useSearchParams();
  const [tab, setTab] = useState(() => planTabOf(params?.get('tab')));
  // A tab stays as it was once opened (an untried change to the plan isn't lost going to the
  // mixes and back); the comparing tabs share one screen, showing the last of the two picked
  // My plan is always there, if hidden: the mixes take their amounts from it
  const [opened, setOpened] = useState(() => new Set(['plan', planTabOf(params?.get('tab'))]));
  const [plan, setPlan] = useState(null);
  // Mixes saved from Compare mixes, which My plan can take its return from
  const [savedMixes, setSavedMixes] = useState(savedMixesAtLoad);
  // Saves (`{ mix }`) or removes (`{ removeId }`) one; true when it was kept
  const changeSavedMix = useCallback(async (change) => {
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ savedMix: change }),
      });
      if (!res.ok) return false;
      const { savedMixes: list } = await res.json();
      setSavedMixes(Array.isArray(list) ? list : []);
      return true;
    } catch {
      return false;
    }
  }, []);
  // A saved mix sent to My plan from Compare mixes
  const [mixToUse, setMixToUse] = useState(null);
  // Securities picked to compare on another page, from the address
  const [startTickers] = useState(() => parseCompare(params?.get('compare')));
  // Of those, the ones hidden in the summary they came from: they open hidden too
  const [startHidden] = useState(() => parseCompare(params?.get('hide')));
  // And the period and view the summary was on
  const [startPeriod] = useState(() => parsePeriod(params?.get('period')));
  const [startMode] = useState(() => parseMode(params?.get('view')));
  const [compareView, setCompareView] = useState(tab === 'securities' ? 'securities' : 'mixes');
  const pick = (next) => {
    setTab(next);
    setOpened((prev) => (prev.has(next) ? prev : new Set([...prev, next])));
    if (next !== 'plan') setCompareView(next);
    // The address follows without a reload, as on the Dividends page
    window.history.replaceState(null, '', planHref(next));
  };
  const useInPlan = (mix) => {
    setMixToUse({ mix, at: Date.now() });
    pick('plan');
  };
  const { displayCurrency, setDisplayCurrency } = usePreferences();
  // The server draws it open; a closed one closes as the page starts
  const railOpen = useSyncExternalStore(subscribeRail, readRailOpen, () => true);
  // The tabs, and on the two compare tabs CAD / USD: stays in sight under the top bar on scroll.
  // No title above it: the tabs say where you are (the page's name stays for screen readers).
  // On Securities on a laptop: `lead`, the picks' figures, then `middle`, the search, then CAD / USD.
  const tabsWith = ({ lead = null, middle = null } = {}) => (
    <div className={styles.tabBar}>
      <PillSwitch
        label="Plan"
        value={tab}
        options={PLAN_TABS}
        onChange={pick}
        className={styles.barTabs}
      />
      {lead && <div className={styles.tabBarLead}>{lead}</div>}
      {middle && <div className={styles.tabBarMiddle}>{middle}</div>}
      {(isSample || tab !== 'plan') && (
        <div className={styles.tabBarEnd}>
          {isSample && <Badge tone="amber">Sample data</Badge>}
          {tab !== 'plan' && (
            <CurrencySwitch value={displayCurrency} onChange={setDisplayCurrency} />
          )}
        </div>
      )}
    </div>
  );
  const tabs = tabsWith();
  const comparingOpened = opened.has('mixes') || opened.has('securities');
  // Where to put new money: the holdings' values in the shown currency
  const valued = useMemo(
    () => buildPortfolioSummary({ holdings, accounts, fxRate, displayCurrency }).holdings,
    [holdings, accounts, fxRate, displayCurrency],
  );

  return (
    <div className={`${styles.layout} ${railOpen ? '' : styles.railClosed}`}>
      <h1 className="sr-only">Plan</h1>
      {/* Laptops: the three as a rail on the left, in place of the tabs in the bar (see .rail);
          narrowed, only their icons, so the page gets the width */}
      <nav className={styles.rail} aria-label="Plan sections">
        <div className={styles.railHead}>
          <button
            type="button"
            className={styles.railBtn}
            onClick={() => saveRailOpen(!railOpen)}
            aria-expanded={railOpen}
            aria-label={railOpen ? 'Narrow the side menu' : 'Widen the side menu'}
            title={railOpen ? 'Narrow the side menu' : 'Widen the side menu'}
          >
            <ChevronsLeft size={16} aria-hidden="true" className={styles.railChevron} />
          </button>
        </div>
        {PLAN_TABS.map(([value, label]) => {
          const Icon = RAIL_ICONS[value];
          return (
            <a
              key={value}
              href={planHref(value)}
              aria-current={tab === value ? 'page' : undefined}
              aria-label={railOpen ? undefined : label}
              title={railOpen ? undefined : label}
              className={`${styles.railItem} ${tab === value ? styles.railItemActive : ''}`}
              onClick={(e) => {
                e.preventDefault();
                if (tab !== value) pick(value);
              }}
            >
              <Icon size={16} aria-hidden="true" />
              <span className={styles.railLabel}>{label}</span>
            </a>
          );
        })}
      </nav>
      <div className={styles.content}>
        {opened.has('plan') && (
          <div hidden={tab !== 'plan'}>
            <CalculatorView
              title="Plan"
              tabs={tabs}
              accounts={accounts}
              holdings={holdings}
              transactions={transactions}
              contributionEntries={contributionEntries}
              fxRate={fxRate}
              savedPlans={savedPlans}
              savedMixes={savedMixes}
              mixToUse={mixToUse}
              onPlan={setPlan}
            />
            <div id="new-money" className={styles.newMoney}>
              <TargetMixCard
                holdings={valued}
                currency={displayCurrency}
                savedMixes={savedMixes}
                planMixId={plan?.mixId || null}
              />
            </div>
          </div>
        )}
        {comparingOpened && (
          <div hidden={tab === 'plan'}>
            <StockAnalyseClient
              title="Plan"
              tabs={tabs}
              tabsWith={tabsWith}
              view={compareView}
              plan={plan}
              savedMixes={savedMixes}
              onSavedMix={isSample ? null : changeSavedMix}
              onUseInPlan={useInPlan}
              startTickers={startTickers}
              startHidden={startHidden}
              startPeriod={startPeriod}
              startMode={startMode}
              transactions={transactions}
              snapshots={snapshots}
              holdings={holdings}
              accounts={accounts}
              fxRate={fxRate}
              isSample={isSample}
            />
          </div>
        )}
      </div>
    </div>
  );
}
