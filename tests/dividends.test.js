import { describe, expect, it } from 'vitest';
import { buildDividendAnalytics } from '@/lib/portfolio/dividends';

describe('Dividend analytics & next-year projection engine', () => {
  const fxRate = { rate: 1.4 };

  it('computes lifetime earned, monthly/yearly totals, and projects next year from active holdings only', () => {
    const transactions = [
      // Monthly payer VDY.TO (currently held)
      { id: '1', ticker: 'VDY.TO', transactionType: 'DIVIDEND', totalAmount: 10, currency: 'CAD', transactionDate: '2026-07-15', brokerageName: 'Wealthsimple', accountName: 'TFSA' },
      { id: '2', ticker: 'VDY.TO', transactionType: 'DIVIDEND', totalAmount: 10, currency: 'CAD', transactionDate: '2026-08-15', brokerageName: 'Wealthsimple', accountName: 'TFSA' },
      { id: '3', ticker: 'VDY.TO', transactionType: 'DIVIDEND', totalAmount: 10, currency: 'CAD', transactionDate: '2026-09-15', brokerageName: 'Wealthsimple', accountName: 'TFSA' },
      { id: '4', ticker: 'VDY.TO', transactionType: 'DIVIDEND', totalAmount: 10, currency: 'CAD', transactionDate: '2026-10-15', brokerageName: 'Wealthsimple', accountName: 'TFSA' },
      { id: '5', ticker: 'VDY.TO', transactionType: 'DIVIDEND', totalAmount: 10, currency: 'CAD', transactionDate: '2026-11-15', brokerageName: 'Wealthsimple', accountName: 'TFSA' },
      // Quarterly payer XEQT.TO (currently held)
      { id: '6', ticker: 'XEQT.TO', transactionType: 'DIVIDEND', totalAmount: 40, currency: 'CAD', transactionDate: '2026-06-30', brokerageName: 'Wealthsimple', accountName: 'TFSA' },
      { id: '7', ticker: 'XEQT.TO', transactionType: 'DIVIDEND', totalAmount: 42, currency: 'CAD', transactionDate: '2026-09-30', brokerageName: 'Wealthsimple', accountName: 'TFSA' },
      // USD payer SCHD ($20 USD = $28 CAD)
      { id: '8', ticker: 'SCHD', transactionType: 'DIVIDEND', totalAmount: 20, currency: 'USD', transactionDate: '2026-09-28', brokerageName: 'Questrade', accountName: 'RRSP' },
      // Previously held payer that was SOLD (not in holdings) — counts toward earned so far, $0 for next year
      { id: '9', ticker: 'SOLD.TO', transactionType: 'DIVIDEND', totalAmount: 25, currency: 'CAD', transactionDate: '2025-11-10', brokerageName: 'Wealthsimple', accountName: 'TFSA' },
      // Non-dividend buy should be ignored
      { id: '10', ticker: 'XEQT.TO', transactionType: 'BUY', totalAmount: -500, currency: 'CAD', transactionDate: '2026-05-01', brokerageName: 'Wealthsimple', accountName: 'TFSA' },
    ];

    const holdings = [
      { ticker: 'VDY.TO', quantity: 60, marketValue: 2800, currency: 'CAD' },
      { ticker: 'XEQT.TO', quantity: 250, marketValue: 8500, currency: 'CAD' },
      { ticker: 'SCHD', quantity: 30, marketValue: 2500, currency: 'USD' },
    ];

    const res = buildDividendAnalytics({
      transactions,
      holdings,
      fxRate,
      displayCurrency: 'CAD',
      referenceDate: '2026-12-14',
    });

    // Total earned: 50 (VDY) + 82 (XEQT) + 28 (SCHD in CAD) + 25 (SOLD in 2025) = 185 CAD
    expect(res.totals.totalEarned).toBe(185);
    expect(res.totals.totalEarnedYtd).toBe(160);
    expect(res.totals.totalPayoutCount).toBe(9);
    expect(res.yearlyBreakdown).toHaveLength(2);

    // Next year projection:
    // VDY: Monthly 10 * 12 = 120
    // XEQT: Quarterly ((40+42)/2) * 4 = 164
    // SCHD: Single quarterly est. 28 * 4 = 112 (yield ~3.2% on 3500 CAD)
    // SOLD: 0 (no longer held)
    expect(res.totals.expectedNextYear).toBe(396);
    expect(res.projectedBySymbol.find((p) => p.symbol === 'SOLD')).toBeUndefined();

    // Yields, both on what is held today: 2800 + 8500 + 2500 USD (3500 CAD) = 14,800
    // Expected: 396 / 14,800. Last 12 months: the 160 paid in 2026 (SOLD's 2025 payout is older)
    expect(res.totals.portfolioForwardYieldPct).toBe(2.68);
    expect(res.totals.trailing12mEarned).toBe(160);
    expect(res.totals.trailing12mYieldPct).toBe(1.08);

    // Holding by holding, last 12 months against next year. SOLD's payout is older than 12
    // months, so it is not listed; XEQT: 82 paid, 164 expected (its next two quarters)
    const bySym = Object.fromEntries(res.yieldChanges.map((c) => [c.symbol, c]));
    expect(bySym.SOLD).toBeUndefined();
    expect(bySym.XEQT).toMatchObject({ received: 82, expected: 164, change: 82, reason: 'more' });
    expect(bySym.VDY).toMatchObject({ received: 50, expected: 120, reason: 'more' });
    expect(res.yieldChanges[0].symbol).toBe('SCHD');
    expect(res.topLifetimeSymbols.find((s) => s.symbol === 'SOLD')?.currentlyHeld).toBe(false);

    // Upcoming dividends for Dec 2026 (current month): VDY ($10) + XEQT ($41) + SCHD ($28) = $79
    expect(res.upcomingThisMonth.monthKey).toBe('2026-12');
    expect(res.upcomingThisMonth.totalExpected).toBe(79);
    expect(res.upcomingThisMonth.items.map((i) => i.symbol).sort()).toEqual(['SCHD', 'VDY', 'XEQT']);

    // Upcoming dividends for Jan 2027 (next month): VDY ($10) only
    expect(res.upcomingNextMonth.monthKey).toBe('2027-01');
    expect(res.upcomingNextMonth.totalExpected).toBe(10);
    expect(res.upcomingNextMonth.items.map((i) => i.symbol)).toEqual(['VDY']);

    // Verify Received status & displayAmount when a payout already landed in current month
    const withDecPayout = buildDividendAnalytics({
      transactions: [
        ...transactions,
        { id: '11', ticker: 'VDY.TO', transactionType: 'DIVIDEND', totalAmount: 10.5, currency: 'CAD', transactionDate: '2026-12-10', brokerageName: 'Wealthsimple', accountName: 'TFSA' },
      ],
      holdings,
      fxRate,
      displayCurrency: 'CAD',
      referenceDate: '2026-12-14',
    });
    const vdyDec = withDecPayout.upcomingThisMonth.items.find((i) => i.symbol === 'VDY');
    expect(vdyDec.status).toBe('Received');
    expect(vdyDec.estimatedAmount).toBe(10.5);
    expect(withDecPayout.upcomingThisMonth.totalReceived).toBe(10.5);
  });

  it('lists a holding sold in the last 12 months as sold', () => {
    // Made-up holdings and figures
    const transactions = [
      { id: '1', ticker: 'OLD.TO', transactionType: 'DIVIDEND', totalAmount: 30, currency: 'CAD', transactionDate: '2026-03-15', brokerageName: 'Broker', accountName: 'TFSA' },
      { id: '2', ticker: 'NEW.TO', transactionType: 'DIVIDEND', totalAmount: 5, currency: 'CAD', transactionDate: '2026-12-01', brokerageName: 'Broker', accountName: 'TFSA' },
    ];
    const holdings = [{ ticker: 'NEW.TO', quantity: 10, marketValue: 1000, currency: 'CAD' }];
    const res = buildDividendAnalytics({ transactions, holdings, fxRate, displayCurrency: 'CAD', referenceDate: '2026-12-14' });
    const old = res.yieldChanges.find((c) => c.symbol === 'OLD');
    expect(old).toMatchObject({ received: 30, expected: 0, change: -30, reason: 'sold' });
  });

  it('splits an upcoming dividend by account, by the shares each holds', () => {
    // Made-up accounts and figures
    const transactions = [
      { id: '1', ticker: 'XEQT.TO', transactionType: 'DIVIDEND', totalAmount: 40, currency: 'CAD', transactionDate: '2026-09-29', brokerageName: 'Broker', accountName: 'TFSA', accountId: 'a1' },
    ];
    const holdings = [
      { ticker: 'XEQT.TO', quantity: 300, marketValue: 9000, currency: 'CAD', accountId: 'a1', accountName: 'TFSA', brokerageName: 'Broker' },
      { ticker: 'XEQT.TO', quantity: 100, marketValue: 3000, currency: 'CAD', accountId: 'a2', accountName: 'RRSP', brokerageName: 'Broker' },
    ];
    const res = buildDividendAnalytics({ transactions, holdings, fxRate, displayCurrency: 'CAD', referenceDate: '2026-12-14' });
    const xeqt = res.upcomingThisMonth.items.find((i) => i.symbol === 'XEQT');
    expect(xeqt.accounts.map((a) => a.accountName)).toEqual(['TFSA', 'RRSP']);
    const [tfsa, rrsp] = xeqt.accounts;
    expect(tfsa.amount).toBeCloseTo(xeqt.estimatedAmount * 0.75, 1);
    expect(rrsp.amount).toBeCloseTo(xeqt.estimatedAmount * 0.25, 1);
  });

  it('names the estimate for the year we are in, and the coming year from December', () => {
    const yearOn = (referenceDate) =>
      buildDividendAnalytics({ transactions: [], holdings: [], fxRate, referenceDate }).nextYear;
    expect(yearOn('2027-01-01')).toBe(2027);
    expect(yearOn('2027-11-30')).toBe(2027);
    expect(yearOn('2026-12-31')).toBe(2027);
    expect(yearOn('2027-12-01')).toBe(2028);
  });
});
