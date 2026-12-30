'use client';

import { Info } from 'lucide-react';
import { useState } from 'react';
import { PlanSheet } from '@/components/calculator/PlanSheet';
import { RULES, STRATEGIES } from '@/lib/swing/strategy';
import styles from './SwingRulesGuide.module.css';

const NAMES = {
  'VFV.TO': 'S&P 500 ETF',
  'XIC.TO': 'Canadian market ETF',
  QQQ: 'Nasdaq 100 ETF',
  MSFT: 'Microsoft',
  AAPL: 'Apple',
  COST: 'Costco',
  'RY.TO': 'Royal Bank',
  'TD.TO': 'TD Bank',
  'CNR.TO': 'CN Rail',
  'BN.TO': 'Brookfield',
  NVDA: 'Nvidia',
  AMZN: 'Amazon',
  META: 'Meta',
  GOOGL: 'Alphabet (Google)',
  'SHOP.TO': 'Shopify',
  'CSU.TO': 'Constellation Software',
};
const ticker = (s) => s.replace(/\.TO$/, '');

/** An info button beside the page title; it opens the swing rules in plain words. */
export function SwingRulesGuide({ slots = 3, amount = 2000 }) {
  const [open, setOpen] = useState(false);
  const part = Math.round(amount / slots).toLocaleString('en-CA');
  const money = amount.toLocaleString('en-CA');
  return (
    <>
      <button
        type="button"
        className={styles.button}
        onClick={() => setOpen(true)}
        aria-label="How the rules work"
        title="How the rules work"
      >
        <Info size={16} aria-hidden="true" />
        <span>How it works</span>
      </button>
      <PlanSheet
        open={open}
        onClose={() => setOpen(false)}
        title="How the rules work"
        closeLabel="Close"
        wide
      >
        <div className={styles.guide}>
          <p className={styles.lead}>
            The app does all of this on its own, once a day after the 4 PM New York close. You do
            not need to decide anything.
          </p>

          <section>
            <h4>
              <span className={`${styles.mark} ${styles.blue}`} aria-hidden="true" />
              The money
            </h4>
            <ul>
              <li>
                Each list (Medium and Higher) has its own pretend ${money}, split into{' '}
                <strong>
                  {slots} parts of about ${part}
                </strong>
                .
              </li>
              <li>So at most {slots} stocks are held at once in each list.</li>
              <li>
                A part not in a trade waits as cash, counted at {(RULES.cashRate * 100).toFixed(1)}%
                a year.
              </li>
            </ul>
          </section>

          <section>
            <h4>
              <span className={`${styles.mark} ${styles.emerald}`} aria-hidden="true" />
              When to buy: both must be true at the close
            </h4>
            <ol>
              <li>
                <strong>The trend is up.</strong> The price is above its average of the last{' '}
                {RULES.trendDays} trading days (about 10 months). This keeps away from stocks in a
                long slide.
              </li>
              <li>
                <strong>It just fell sharply.</strong> Over the last day or two it dropped hard for
                it (its 2-day RSI is under {RULES.rsiBuyBelow}).
              </li>
            </ol>
            <p>
              If both are true and a part is free, it{' '}
              <strong>buys at that day’s closing price</strong>. If more stocks qualify than there
              are free parts, the ones that fell hardest go first.
            </p>
          </section>

          <section>
            <h4>
              <span className={`${styles.mark} ${styles.red}`} aria-hidden="true" />
              When to sell: whichever comes first
            </h4>
            <ol>
              <li>
                <strong>It bounced.</strong> The close is back above its average of the last{' '}
                {RULES.exitAverageDays} trading days. Usually after 1 to 3 days.
              </li>
              <li>
                <strong>Time is up.</strong> After {RULES.maxHoldDays} trading days it is sold at
                that close anyway, at a profit or a loss.
              </li>
            </ol>
            <p>
              Weekends do not count: a stock bought on a Monday is sold by the next Monday at the
              latest. The money from a sale goes back into its part and waits for the next buy.
            </p>
          </section>

          <section>
            <h4>
              <span className={`${styles.mark} ${styles.purple}`} aria-hidden="true" />
              The stocks it watches
            </h4>
            <div className={styles.lists}>
              {Object.values(STRATEGIES).map((st) => (
                <div key={st.key}>
                  <p className={styles.listTitle}>
                    {st.label} risk ({st.symbols.length}){' '}
                    <span className={styles.muted}>· {st.description}</span>
                  </p>
                  <ul className={styles.symbols}>
                    {st.symbols.map((sym) => (
                      <li key={sym}>
                        <strong>{ticker(sym)}</strong>{' '}
                        <span className={styles.muted}>{NAMES[sym] ?? ''}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <p>Why these:</p>
            <ul>
              <li>
                <strong>Big, healthy names and broad ETFs.</strong> The rule bets that a sharp drop
                bounces back within days. Large companies usually do; small or troubled ones often
                keep falling.
              </li>
              <li>
                <strong>Easy to trade.</strong> They trade heavily every day, so buying or selling
                at the closing price is realistic.
              </li>
              <li>
                <strong>Canadian and US, all held at Wealthsimple or Questrade.</strong>
              </li>
              <li>
                <strong>Two levels of risk.</strong> Medium keeps to broad ETFs and steadier
                companies. Higher adds faster-moving stocks: bigger wins and deeper falls.
              </li>
              <li>
                <strong>Tested on these exact lists.</strong> The 10-year estimates come from them.
                They were picked knowing these companies did well, which flatters the history:
                another reason the paper test from today counts more.
              </li>
            </ul>
          </section>

          <section>
            <h4>
              <span className={`${styles.mark} ${styles.amber}`} aria-hidden="true" />
              An example
            </h4>
            <ul>
              <li>Microsoft has risen for months and is well above its 200-day average.</li>
              <li>
                On Monday it drops 2.5% on a bad-news day. The rule says buy: ${part} goes in at
                Monday’s close, say $460.
              </li>
              <li>
                On Wednesday it closes at $472, back above its 5-day average. The rule says sell:
                about +2.6%, or <strong>+$17</strong>.
              </li>
              <li>Had it kept falling, it would be sold at the next Monday’s close, at a loss.</li>
            </ul>
          </section>

          <section>
            <h4>
              <span className={`${styles.mark} ${styles.blue}`} aria-hidden="true" />
              How often it buys
            </h4>
            <p>
              Only when the rule is met: no buy is forced. Over the last 10 years each list bought
              about 2 to 3 times a week on average. About 1 week in 8 had none, and in falling
              markets (like 2022) it waited weeks, as most stocks were below their 200-day average.
            </p>
          </section>

          <section>
            <h4>
              <span className={`${styles.mark} ${styles.emerald}`} aria-hidden="true" />
              Why it works more often than not
            </h4>
            <p>
              Big, healthy stocks in an uptrend tend to recover quickly from sharp, short drops, as
              buyers step in. The rule buys in the panic and sells once the price recovers. About 7
              in 10 trades ended in profit over the last 10 years, with wins of about +2% and losses
              of about −2.5% to −3%. The {RULES.maxHoldDays}-day limit keeps losing trades from
              dragging on.
            </p>
          </section>

          <section>
            <h4>
              <span className={`${styles.mark} ${styles.neutral}`} aria-hidden="true" />
              What it does not do
            </h4>
            <ul>
              <li>
                It does not read news, guess, or use AI. The same prices always give the same
                trades.
              </li>
              <li>
                It never buys outside its list, and never holds longer than {RULES.maxHoldDays}{' '}
                trading days.
              </li>
              <li>
                Results count dividends, but no trading costs or tax. US stocks need a USD account
                to avoid a currency fee on each trade.
              </li>
            </ul>
          </section>

          <p className={styles.note}>
            Past results are no promise. These are pretend trades from rules, not financial advice.
          </p>
        </div>
      </PlanSheet>
    </>
  );
}
