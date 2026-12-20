import { describe, expect, it } from 'vitest';
import {
  buildPortfolioSummary,
  computeEstimatedTotalReturn,
  computeNetDepositsInCurrency,
  computePerformanceMetrics,
  convertCurrency,
} from '@/lib/portfolio/calculator';

describe('Portfolio calculation engine', () => {
  it('converts CAD and USD accurately and returns null on invalid FX rates', () => {
    expect(convertCurrency(100, 'USD', 'CAD', 1.4)).toBeCloseTo(140, 4);
    expect(convertCurrency(140, 'CAD', 'USD', 1.4)).toBeCloseTo(100, 4);
    expect(convertCurrency(250, 'CAD', 'CAD', null)).toBe(250);
    expect(convertCurrency(100, 'USD', 'CAD', null)).toBeNull();
    expect(convertCurrency(100, 'USD', 'CAD', 0)).toBeNull();
  });

  it('aggregates CAD and USD holdings across Questrade, Wealthsimple, and manual accounts', () => {
    const accounts = [
      { id: 'a1', brokerageName: 'Questrade', accountName: 'TFSA', currency: 'CAD', cashBalance: 1000 },
      { id: 'a2', brokerageName: 'Wealthsimple', accountName: 'RRSP', currency: 'USD', cashBalance: 500 },
    ];
    const holdings = [
      {
        id: 'h1',
        accountId: 'a1',
        brokerageName: 'Questrade',
        accountName: 'TFSA',
        ticker: 'XEQT.TO',
        assetType: 'ETF',
        quantity: 100,
        averageCost: 30,
        currentPrice: 35,
        currency: 'CAD',
        costBasisReliable: true,
      },
      {
        id: 'h2',
        accountId: 'a2',
        brokerageName: 'Wealthsimple',
        accountName: 'RRSP',
        ticker: 'VOO',
        assetType: 'ETF',
        quantity: 10,
        averageCost: 400,
        currentPrice: 500,
        currency: 'USD',
        costBasisReliable: true,
      },
      {
        id: 'h3',
        accountId: 'a2',
        brokerageName: 'Manual',
        accountName: 'Manual',
        ticker: 'AAPL',
        assetType: 'Equity',
        quantity: 5,
        averageCost: null,
        currentPrice: 200,
        currency: 'USD',
        costBasisReliable: false,
      },
    ];

    const summary = buildPortfolioSummary({
      holdings,
      accounts,
      fxRate: { rate: 1.4, source: 'Bank of Canada' },
      displayCurrency: 'CAD',
    });

    // Holdings CAD = 3500 + (5000 * 1.4) + (1000 * 1.4) = 11900
    // Cash CAD = 1000 + (500 * 1.4) = 1700
    expect(summary.totals.totalPortfolioCad).toBeCloseTo(13600, 2);
    expect(summary.totals.totalPortfolioUsd).toBeCloseTo(13600 / 1.4, 2);
    expect(summary.totals.totalCashCad).toBeCloseTo(1700, 2);

    // Reliable cost basis excludes AAPL (h3)
    expect(summary.totals.reliableCostBasisCount).toBe(2);
    expect(summary.totals.totalHoldingsCount).toBe(3);
    expect(summary.totals.hasIncompleteCostBasis).toBe(true);
    // Invested CAD = 3000 + (4000 * 1.4) = 8600
    expect(summary.totals.investedDisplay).toBeCloseTo(8600, 2);
    // Gain CAD = 500 + (1000 * 1.4) = 1900
    expect(summary.totals.unrealizedGainDisplay).toBeCloseTo(1900, 2);

    expect(summary.allocations.byBrokerage.map((b) => b.label)).toEqual(
      expect.arrayContaining(['Questrade', 'Wealthsimple', 'Manual'])
    );
  });

  it('never silently adds CAD and USD when FX rate is unavailable', () => {
    const summary = buildPortfolioSummary({
      holdings: [
        { id: 'h1', ticker: 'XEQT.TO', quantity: 10, currentPrice: 30, currency: 'CAD' },
        { id: 'h2', ticker: 'VOO', quantity: 1, currentPrice: 500, currency: 'USD' },
      ],
      accounts: [],
      fxRate: { rate: null, source: 'Unavailable', unavailable: true },
      displayCurrency: 'CAD',
    });

    expect(summary.fxRate.unavailable).toBe(true);
    expect(summary.totals.fxMissingForConversion).toBe(true);
    expect(summary.totals.totalPortfolioCad).toBeNull();
    expect(summary.totals.totalPortfolioUsd).toBeNull();
    expect(summary.totals.holdingsCadNative).toBe(300);
    expect(summary.totals.holdingsUsdNative).toBe(500);
  });

  it('separates portfolio growth from net deposits and investment returns', () => {
    const snapshots = [
      { snapshotDate: '2026-01-01', totalValueCad: 10000, totalValueUsd: 7000 },
      { snapshotDate: '2026-06-01', totalValueCad: 13500, totalValueUsd: 9500 },
    ];
    const transactions = [
      { transactionDate: '2026-02-01', transactionType: 'DEPOSIT', totalAmount: 2000, currency: 'CAD' },
      { transactionDate: '2026-03-01', transactionType: 'WITHDRAWAL', totalAmount: -500, currency: 'CAD' },
    ];

    const flows = computeNetDepositsInCurrency(transactions, 'CAD', 1.4, {
      startDate: '2026-01-01',
      endDate: '2026-06-01',
    });
    expect(flows.netDeposits).toBe(1500);

    const metrics = computePerformanceMetrics({
      snapshots,
      transactions,
      currency: 'CAD',
      usdToCadRate: 1.4,
    });
    expect(metrics.hasSufficientData).toBe(true);
    expect(metrics.portfolioGrowthValue).toBe(3500);
    expect(metrics.netDeposits).toBe(1500);
    expect(metrics.investmentReturnValue).toBe(2000);
    expect(metrics.investmentReturnPct).toBeCloseTo((2000 / 10750) * 100, 4);
  });

  it('estimates account total return from synced net cash flows in display currency', () => {
    const estimate = computeEstimatedTotalReturn({
      currentValue: 1540,
      currency: 'CAD',
      usdToCadRate: 1.4,
      transactions: [
        { transactionType: 'DEPOSIT', totalAmount: 1000, currency: 'CAD' },
        { transactionType: 'TRANSFER_IN', totalAmount: 500, currency: 'CAD' },
        { transactionType: 'WITHDRAWAL', totalAmount: -100, currency: 'CAD' },
        { transactionType: 'TRANSFER', totalAmount: -20, currency: 'USD' },
        { transactionType: 'BUY', totalAmount: -200, currency: 'CAD' },
      ],
    });

    expect(estimate.netExternalFlows).toBeCloseTo(1372, 2);
    expect(estimate.totalReturnValue).toBeCloseTo(168, 2);
    expect(estimate.totalReturnPct).toBeCloseTo((168 / 1372) * 100, 4);
  });

  it('does not estimate a return without positive, fully convertible cash flows', () => {
    expect(
      computeEstimatedTotalReturn({
        currentValue: 100,
        transactions: [{ transactionType: 'BUY', totalAmount: -100, currency: 'CAD' }],
      })
    ).toBeNull();
    expect(
      computeEstimatedTotalReturn({
        currentValue: 100,
        currency: 'CAD',
        transactions: [
          { transactionType: 'DEPOSIT', totalAmount: 100, currency: 'USD' },
        ],
      })
    ).toBeNull();
  });

  it('reports insufficient historical data when fewer than 2 snapshots exist', () => {
    const metrics = computePerformanceMetrics({
      snapshots: [{ snapshotDate: '2026-01-01', totalValueCad: 10000, totalValueUsd: 7000 }],
    });
    expect(metrics.hasSufficientData).toBe(false);
    expect(metrics.portfolioGrowthPct).toBeNull();
  });
});
