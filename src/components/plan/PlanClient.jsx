'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { PillSwitch } from '@/components/common/PillSwitch';
import { CalculatorView } from '@/components/calculator/CalculatorView';
import { StockAnalyseClient } from '@/components/analyse/StockAnalyseClient';
import styles from './PlanClient.module.css';

export const PLAN_TABS = [
  ['plan', 'My plan'],
  ['mixes', 'Compare mixes'],
  ['securities', 'Securities'],
];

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
  contributionEntries = [],
  fxRate = null,
  savedPlans = {},
  isSample = false,
}) {
  const params = useSearchParams();
  const [tab, setTab] = useState(() => planTabOf(params?.get('tab')));
  // A tab stays as it was once opened (an untried change to the plan isn't lost going to the
  // mixes and back); the comparing tabs share one screen, showing the last of the two picked
  // My plan is always there, if hidden: the mixes take their amounts from it
  const [opened, setOpened] = useState(() => new Set(['plan', planTabOf(params?.get('tab'))]));
  const [plan, setPlan] = useState(null);
  const [compareView, setCompareView] = useState(tab === 'securities' ? 'securities' : 'mixes');
  const pick = (next) => {
    setTab(next);
    setOpened((prev) => (prev.has(next) ? prev : new Set([...prev, next])));
    if (next !== 'plan') setCompareView(next);
    // The address follows without a reload, as on the Dividends page
    window.history.replaceState(null, '', planHref(next));
  };
  const tabs = (
    <PillSwitch
      label="Plan"
      value={tab}
      options={PLAN_TABS}
      onChange={pick}
      className={styles.tabs}
    />
  );
  const comparingOpened = opened.has('mixes') || opened.has('securities');

  return (
    <>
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
            onPlan={setPlan}
          />
        </div>
      )}
      {comparingOpened && (
        <div hidden={tab === 'plan'}>
          <StockAnalyseClient
            title="Plan"
            tabs={tabs}
            view={compareView}
            plan={plan}
            holdings={holdings}
            accounts={accounts}
            fxRate={fxRate}
            isSample={isSample}
          />
        </div>
      )}
    </>
  );
}
