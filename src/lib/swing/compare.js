/**
 * The comparison table's rows: one per portfolio (Swing: each version on each list; Intraday:
 * each version), its paper result since its own start and its backtest estimate. Each row is one
 * portfolio on its own; nothing is added together.
 */
import { STRATEGIES } from '@/lib/swing/strategy';
import { V1_RISK_VARIANTS } from '@/lib/swing/swingV2';

/** Average trade, profit factor (gains over losses, in % of each trade) and average hold. */
export function tradeStats(trades, hold = (t) => t.days) {
  if (!trades?.length) return { avgTradePct: null, profitFactor: null, avgHold: null };
  const gains = trades.filter((t) => t.returnPct > 0).reduce((s, t) => s + t.returnPct, 0);
  const losses = -trades.filter((t) => t.returnPct <= 0).reduce((s, t) => s + t.returnPct, 0);
  return {
    avgTradePct: trades.reduce((s, t) => s + t.returnPct, 0) / trades.length,
    profitFactor: losses > 0 ? gains / losses : null,
    avgHold: trades.reduce((s, t) => s + (hold(t) || 0), 0) / trades.length,
  };
}

const pick = (s, extra = {}) =>
  s
    ? {
        returnPct: s.returnPct ?? null,
        rightPct: s.rightPct ?? null,
        worstDropPct: s.worstDropPct ?? null,
        trades: s.trades ?? 0,
        ...extra,
      }
    : null;

/** The rows for { kind, settings, v1, v2 } as the compare route gathers them. */
export function compareRows({ kind, settings, v1, v2 }) {
  if (kind === 'swing') {
    const rows = [];
    // Every backtest in this table covers the same window (the estimates' common one); each
    // card elsewhere keeps its own longer history
    const shared = Object.values(v2).find((r) => r?.estimates?.common)?.estimates ?? null;
    const window = shared?.common ?? null;
    const v2Estimate = (e, incomplete = null) => ({
      incomplete,
      ...pick(e, {
        avgTradePct: e.avgTradePct,
        profitFactor: e.profitFactor,
        avgHold: e.avgDays,
      }),
      perYearPct: e.perYearPct,
      since: window?.start ?? null,
      until: window?.end ?? null,
    });
    for (const list of Object.values(STRATEGIES)) {
      const r = v1.report[list.key];
      const est = v1.estimates[list.key];
      const v1Common = shared?.v1?.[list.key]?.common;
      rows.push({
        key: `swing-v1-${list.key}`,
        version: 'V1',
        name: 'Swing V1: sells on the bounce (original)',
        portfolio: list.key,
        portfolioLabel: `${list.label} risk`,
        since: settings.start,
        paper: settings.start ? pick(r.summary, tradeStats(r.trades)) : null,
        estimate: v1Common
          ? {
              ...pick(v1Common, {
                avgTradePct: v1Common.avgTradePct,
                profitFactor: v1Common.profitFactor,
                avgHold: v1Common.avgHold,
              }),
              perYearPct: v1Common.perYearPct,
              since: window.start,
              until: window.end,
            }
          : est
            ? {
                ...pick(est, v1.estimateStats?.[list.key] ?? {}),
                perYearPct: est.perYearPct,
                since: est.since,
              }
            : null,
      });
      const norm = shared?.['v1-normalised']?.[list.key]?.common;
      if (norm) {
        rows.push({
          key: `swing-v1n-${list.key}`,
          version: 'V1N',
          name: 'Swing V1 normalised: next open, 0.05% each way (comparison only)',
          portfolio: list.key,
          portfolioLabel: `${list.label} risk`,
          // A calculation to compare against, never a portfolio: no paper trading, never "best"
          comparison: true,
          since: null,
          paper: null,
          estimate: v2Estimate(norm, shared['v1-normalised'][list.key].incomplete),
        });
      }
      // V1 with V2's stop, target or trailing stop, bought at the signal day's close as V1 is:
      // calculations to compare against, never portfolios (no paper trading, never "best")
      for (const variant of Object.values(V1_RISK_VARIANTS)) {
        const e = shared?.[variant.key]?.[list.key];
        if (!e?.common) continue;
        rows.push({
          key: `swing-${variant.key}-${list.key}`,
          version: variant.label,
          name: `Swing ${variant.name} (comparison only)`,
          portfolio: list.key,
          portfolioLabel: `${list.label} risk`,
          comparison: true,
          since: null,
          paper: null,
          estimate: {
            ...v2Estimate(e.common, e.incomplete),
            // Stops taken on a day with only a daily bar that also reached the target
            ambiguous: e.common.ambiguous ?? 0,
          },
        });
      }
      for (const [key, report] of Object.entries(v2)) {
        const p = report.portfolios[list.key];
        const e = report.estimates?.[key]?.[list.key];
        rows.push({
          key: `${key}-${list.key}`,
          version: report.label,
          name: `Swing ${report.label}: ${report.name.toLowerCase()}`,
          portfolio: list.key,
          portfolioLabel: `${list.label} risk`,
          since: report.settings.start,
          paper: p.summary
            ? pick(p.summary, {
                avgTradePct: p.summary.avgTradePct,
                profitFactor: p.summary.profitFactor,
                avgHold: p.summary.avgDays,
              })
            : null,
          estimate: e
            ? e.common
              ? v2Estimate(e.common, e.incomplete)
              : {
                  ...pick(e.all, {
                    avgTradePct: e.all.avgTradePct,
                    profitFactor: e.all.profitFactor,
                    avgHold: e.all.avgDays,
                  }),
                  perYearPct: e.all.perYearPct,
                  since: e.since,
                }
            : null,
        });
      }
    }
    return rows;
  }
  const r2 = v2['intraday-v2'];
  // V1's rules at V2's costs, and also bought at the next bar's open: calculations to compare
  // against, never portfolios (no paper trading, never "best")
  const variant = (key, version, name) => {
    const e = v1.variants?.[key];
    return e?.estimate
      ? [
          {
            key: `intraday-${key}`,
            version,
            name,
            portfolio: 'intraday',
            portfolioLabel: 'One portfolio',
            comparison: true,
            since: null,
            paper: null,
            estimate: {
              ...pick(e.estimate, e.stats ?? {}),
              perMonthPct: e.estimate.perMonthPct,
              since: e.since,
            },
          },
        ]
      : [];
  };
  return [
    {
      key: 'intraday-v1',
      version: 'V1',
      name: 'Intraday V1: opening-range breakout (original, 0.03% each way)',
      portfolio: 'intraday',
      portfolioLabel: 'One portfolio',
      since: settings.intradayStart,
      paper: v1.summary
        ? pick(
            v1.summary,
            tradeStats(v1.trades, (t) => minutesHeld(t)),
          )
        : null,
      estimate: v1.estimate
        ? {
            ...pick(v1.estimate, v1.estimateStats ?? {}),
            perMonthPct: v1.estimate.perMonthPct,
            since: v1.since,
          }
        : null,
    },
    ...variant('v1-normalised', 'V1N', 'Intraday V1 normalised: 0.05% each way (comparison only)'),
    ...variant(
      'v1-next-open',
      'V1O',
      "Intraday V1 at the next bar's open, 0.05% each way (comparison only)",
    ),
    {
      key: 'intraday-v2',
      version: 'V2',
      name: 'Intraday V2: breakout with VWAP and volume (0.05% each way)',
      portfolio: 'intraday',
      portfolioLabel: 'One portfolio',
      since: r2.settings.start,
      paper: r2.summary
        ? pick(r2.summary, {
            avgTradePct: r2.summary.avgTradePct,
            profitFactor: r2.summary.profitFactor,
            avgHold: r2.summary.avgMinutes,
          })
        : null,
      estimate: r2.estimate
        ? {
            ...pick(r2.estimate, {
              avgTradePct: r2.estimate.avgTradePct,
              profitFactor: r2.estimate.profitFactor,
              avgHold: r2.estimate.avgMinutes,
            }),
            perMonthPct: r2.estimate.perMonthPct,
            since: r2.estimate.since,
          }
        : null,
    },
  ];
}

/** Minutes a V1 intraday trade was held. */
export function minutesHeld(t) {
  if (!t.buyTime || !t.sellTime) return null;
  return Math.round((Date.parse(t.sellTime) - Date.parse(t.buyTime)) / 60000);
}
