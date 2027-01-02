import { buildPortfolioSummary } from '@/lib/portfolio/calculator';
import { buildRegisteredContributions } from '@/lib/portfolio/contributions';
import { buildContributionRoom } from '@/lib/portfolio/contributionLimits';
import { buildDividendAnalytics } from '@/lib/portfolio/dividends';
import { detectRecurringPurchases } from '@/lib/portfolio/recurringPurchases';
import { computePortfolioSectorBreakdown } from '@/lib/portfolio/sectorBreakdown';
import { getAccountDisplayName } from '@/utils/format';

const round2 = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;

function formatMoney(amount, currency = 'CAD') {
  const num = Number(amount);
  if (!Number.isFinite(num)) return 'N/A';
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num).toLocaleString('en-CA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}$${abs} ${currency}`;
}

/**
 * Builds a compact, accurate snapshot of the authenticated user's live portfolio
 * so both LLM providers and the built-in query fallback answer with real numbers.
 */
export function buildAiPortfolioContext(data, { displayCurrency = 'CAD', craRoomOverrides = {}, fundProfiles = {} } = {}) {
  const currency = displayCurrency === 'USD' ? 'USD' : 'CAD';
  const fxRate = data?.fxRate || null;
  const accounts = data?.accounts || [];
  const holdings = data?.holdings || [];
  const transactions = data?.transactions || [];
  const snapshots = data?.snapshots || [];
  const contributionEntries = data?.contributionEntries || [];

  const summary = buildPortfolioSummary({
    holdings,
    accounts,
    snapshots,
    fxRate,
    displayCurrency: currency,
  });

  const contributions = buildRegisteredContributions({
    accounts,
    transactions,
    manualEntries: contributionEntries,
    fxRate,
    targetCurrency: currency,
  });

  const contributionRoom = buildContributionRoom({
    contributions,
    overrides: craRoomOverrides,
    fxRate,
    targetCurrency: currency,
  });

  const dividends = buildDividendAnalytics({
    transactions,
    holdings,
    fxRate,
    displayCurrency: currency,
  });

  const recurring = detectRecurringPurchases(transactions);
  // `fundProfiles`: each holding's sectors from live sources (getFundProfiles)
  const sectors = computePortfolioSectorBreakdown(summary.holdings || holdings, fundProfiles);

  const accountDetails = accounts.map((acct) => ({
    id: acct.id,
    name: getAccountDisplayName(acct),
    brokerage: acct.brokerageName || 'Unknown',
    type: acct.accountType || 'Unknown',
    currency: acct.currency || 'CAD',
    cashBalance: round2(acct.cashBalance),
    totalBalance: round2(acct.totalBalance),
  }));

  const totalPortfolioValue = Number(summary?.totals?.totalPortfolioDisplay || 0);
  const totalCash = Number(summary?.totals?.totalCashDisplay || 0);
  const totalInvestments = Math.max(0, totalPortfolioValue - totalCash);

  const holdingDetails = (summary.holdings || [])
    .slice()
    .sort((a, b) => Number(b.marketValueDisplay || 0) - Number(a.marketValueDisplay || 0))
    .map((h) => ({
      ticker: h.ticker,
      name: h.name || h.ticker,
      brokerage: h.brokerageName || '',
      account: h.accountName || h.accountType || '',
      accountType: h.accountType || '',
      shares: Number(h.quantity || 0),
      avgCost: round2(h.averageCost),
      currentPrice: round2(h.currentPrice),
      nativeCurrency: h.currency || 'CAD',
      marketValueDisplay: round2(h.marketValueDisplay),
      gainOrLossDisplay: round2(h.unrealizedGainDisplay),
      gainOrLossPct: round2(h.unrealizedGainPct),
      weightPct:
        totalPortfolioValue > 0
          ? round2((Number(h.marketValueDisplay || 0) / totalPortfolioValue) * 100)
          : 0,
    }));

  const contributionDetails = contributionRoom.map((room) => {
    const group = contributions.byType?.find((g) => g.accountType === room.accountType);
    const annual = Object.entries(group?.byYearMap || {})
      .sort(([a], [b]) => Number(b) - Number(a))
      .map(([yr, vals]) => ({
        year: Number(yr),
        contributions: round2(vals.contributions),
        withdrawals: round2(vals.withdrawals),
      }));

    return {
      accountType: room.accountType,
      year: room.year,
      limit: room.limit != null ? round2(room.limit) : null,
      contributedThisYear: round2(room.contributed),
      remainingRoom: room.remaining != null ? round2(room.remaining) : null,
      overContributed: round2(room.overContributed),
      totalUntilNow: round2(group?.totalUntilNow || 0),
      netContributions: round2(group?.netContributions || 0),
      isPersonalCraLimit: Boolean(room.isPersonal),
      lifetimeLimit: room.lifetimeLimit != null ? round2(room.lifetimeLimit) : null,
      lifetimeRemaining: room.lifetimeRemaining != null ? round2(room.lifetimeRemaining) : null,
      roomNote:
        room.limit == null ? `Room unknown. ${room.note}` : room.isEstimate ? room.note : null,
      byYear: annual,
    };
  });

  const recentTransactions = transactions.slice(0, 40).map((tx) => ({
    date: String(tx.transactionDate || '').slice(0, 10),
    type: tx.transactionType,
    ticker: tx.ticker || null,
    amount: round2(tx.totalAmount),
    currency: tx.currency || 'CAD',
    brokerage: tx.brokerageName || '',
    account: tx.accountName || '',
    description: tx.description || '',
  }));

  const recurringDetails = (recurring?.allItems || [])
    .filter((item) => item.isActive)
    .map((item) => ({
      ticker: item.ticker,
      brokerage: item.brokerageName,
      account: item.accountName,
      orderAmount: round2(item.orderAmount),
      currency: item.currency || 'CAD',
      cadence: item.cadence || 'Recurring',
      estimatedMonthly: round2(item.estimatedMonthly || 0),
    }));

  const divTotals = dividends?.totals || {};

  return {
    asOf: new Date().toISOString(),
    displayCurrency: currency,
    fxUsdToCad: fxRate?.rate ? round2(fxRate.rate) : null,
    isSampleData: Boolean(data?.isSample),
    totals: {
      totalPortfolioValue: round2(totalPortfolioValue),
      totalInvestments: round2(totalInvestments),
      totalCash: round2(totalCash),
      totalCostBasis: round2(summary?.totals?.investedDisplay),
      totalGainOrLoss: round2(summary?.totals?.unrealizedGainDisplay),
      totalGainOrLossPct: round2(summary?.totals?.unrealizedGainPct),
      holdingsCount: holdingDetails.length,
      accountsCount: accountDetails.length,
    },
    accounts: accountDetails,
    holdings: holdingDetails,
    contributions: contributionDetails,
    dividends: {
      totalEarnedAllTime: round2(divTotals.totalEarned),
      ytdEarned: round2(divTotals.totalEarnedYtd),
      trailing12Months: round2(divTotals.trailing12mEarned),
      projectedAnnual: round2(divTotals.expectedNextYear),
      topPayers: (dividends?.topLifetimeSymbols || []).slice(0, 10).map((t) => ({
        ticker: t.symbol,
        totalEarned: round2(t.total),
        payoutCount: t.count,
      })),
    },
    recurringPurchases: {
      activeCount: recurringDetails.length,
      estimatedMonthlyTotal: round2(
        recurringDetails.reduce((sum, r) => sum + Number(r.estimatedMonthly || 0), 0)
      ),
      items: recurringDetails,
    },
    sectors: sectors.slice(0, 12).map((s) => ({
      sector: s.sector || s.name,
      weightPct: round2(s.weightPct ?? s.percentage ?? 0),
      value: round2(s.value ?? 0),
    })),
    recentTransactions,
  };
}

export function buildAssistantSystemPrompt(context) {
  const c = context.displayCurrency;
  return [
    'You are UnifiedWealth AI, an expert personal wealth, Canadian registered accounts (TFSA, FHSA, RRSP, RESP), and portfolio analytics assistant embedded inside the UnifiedWealth app.',
    `All portfolio summary totals below are expressed in ${c} (FX USD->CAD: ${context.fxUsdToCad ?? 'N/A'}) as of ${context.asOf}.`,
    '',
    'Rules:',
    '- Answer directly, clearly, and concisely using the exact numbers from the user’s live portfolio JSON below.',
    '- Never invent holdings, balances, transactions, or CRA limits that are not in the data. If something is missing or unclear, state what is missing.',
    '- Use Markdown formatting (bullet points, bold key figures, short tables where helpful) so answers are easy to scan.',
    '- Call the result on current holdings a "gain" or a "loss" on what they hold now. Do not use the word "unrealized".',
    '- When discussing Canadian tax/CRA rules (TFSA, RRSP, FHSA, RESP), give helpful factual guidance while noting that official CRA My Account figures govern final tax filings.',
    '- For general investing or financial questions outside their specific numbers, answer helpfully and tie back to their portfolio when relevant.',
    '',
    'USER PORTFOLIO DATA (JSON):',
    JSON.stringify(context),
  ].join('\n');
}

export function formatContextSummaryLine(context) {
  const c = context.displayCurrency;
  return `Portfolio ${formatMoney(context.totals.totalPortfolioValue, c)} across ${context.totals.accountsCount} accounts and ${context.totals.holdingsCount} holdings.`;
}
