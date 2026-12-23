import { describe, expect, it } from 'vitest';
import { rateOn, realizedGains, usdTradeRange } from '@/lib/tax/acb';

const accounts = [
  { id: 'cash', accountType: 'Non-Registered', accountName: 'Cash' },
  { id: 'margin', accountType: 'Margin', accountName: 'Margin' },
  { id: 'tfsa', accountType: 'TFSA', accountName: 'TFSA' },
];
let n = 0;
const tx = (accountId, transactionDate, transactionType, ticker, quantity, price, extra = {}) => ({
  id: `t${(n += 1)}`,
  accountId,
  transactionDate,
  transactionType,
  ticker,
  quantity,
  price,
  fees: 0,
  currency: 'CAD',
  ...extra,
});
const run = (transactions, extra = {}) => realizedGains({ transactions, accounts, year: 2025, ...extra });

describe('adjusted cost base from trades', () => {
  it('averages the cost across buys and accounts, fees in, and counts only that year', () => {
    const r = run([
      tx('cash', '2024-03-01', 'BUY', 'XYZ', 100, 10, { fees: 10 }), // 1,010
      tx('margin', '2025-02-01', 'BUY', 'xyz', 100, 20), // 2,000, same security in another account
      tx('cash', '2025-06-01', 'SELL', 'XYZ', -50, 25, { fees: 10 }), // 1,240 in
      tx('cash', '2026-01-10', 'SELL', 'XYZ', 50, 30),
    ]);
    expect(r.sales).toHaveLength(1);
    // 3,010 / 200 × 50 = 752.50
    expect(r.sales[0]).toMatchObject({ proceeds: 1240, acb: 752.5, gain: 487.5, flags: [] });
    expect(r).toMatchObject({ capitalGains: 487.5, capitalLosses: 0, net: 487.5, needsReview: false });
  });

  it('leaves out registered accounts', () => {
    const r = run([tx('tfsa', '2025-01-05', 'BUY', 'ABC', 10, 10), tx('tfsa', '2025-05-05', 'SELL', 'ABC', 10, 50)]);
    expect(r.sales).toEqual([]);
  });

  it('a split spreads the same cost over more shares', () => {
    const r = run([
      tx('cash', '2025-01-02', 'BUY', 'S', 10, 100),
      tx('cash', '2025-03-03', 'SPLIT', 'S', 30, 0),
      tx('cash', '2025-04-01', 'SELL', 'S', 40, 30),
    ]);
    expect(r.sales[0]).toMatchObject({ acb: 1000, proceeds: 1200, gain: 200 });
  });

  it('puts US dollars into Canadian at the Bank of Canada rate of each trade day', () => {
    const usd = { currency: 'USD' };
    const r = run(
      [tx('cash', '2025-01-04', 'BUY', 'MSFT', 10, 400, usd), tx('cash', '2025-07-02', 'SELL', 'MSFT', 10, 500, usd)],
      // 4 January 2025 was a Saturday: the Friday rate counts.
      { usdCad: { '2025-01-03': 1.44, '2025-07-02': 1.36 } }
    );
    // 5,000 × 1.36 − 4,000 × 1.44 = 6,800 − 5,760
    expect(r.sales[0]).toMatchObject({ proceeds: 6800, acb: 5760, gain: 1040, flags: [] });
    expect(r.usedFallbackFx).toBe(false);
  });

  it('flags the estimate when a rate is missing', () => {
    const usd = { currency: 'USD' };
    const r = run([tx('cash', '2025-01-06', 'BUY', 'M', 1, 100, usd), tx('cash', '2025-02-06', 'SELL', 'M', 1, 110, usd)], {
      fallbackRate: 1.4,
    });
    expect(r.sales[0]).toMatchObject({ gain: 14, flags: ['fx-estimate'] });
    expect(r).toMatchObject({ usedFallbackFx: true, needsReview: true });
  });

  it('flags shares sold that the history does not show being bought, and leaves their gain out', () => {
    const r = run([tx('cash', '2025-01-02', 'BUY', 'Q', 10, 10), tx('cash', '2025-02-02', 'SELL', 'Q', 20, 15)]);
    expect(r.sales[0]).toMatchObject({ proceeds: 150, acb: 100, gain: 50, flags: ['short'] });
  });

  it('flags shares moved in, whose cost is not in the data', () => {
    const r = run([tx('cash', '2025-01-02', 'TRANSFER_IN', 'Q', 10, 0), tx('cash', '2025-02-02', 'SELL', 'Q', 10, 15)]);
    expect(r.sales[0].flags).toContain('unknown-cost');
  });
});

describe('superficial losses', () => {
  it('denies a loss bought back within 30 days and adds it to the new cost', () => {
    const r = run([
      tx('cash', '2025-01-02', 'BUY', 'L', 100, 50),
      tx('cash', '2025-03-03', 'SELL', 'L', 100, 40), // loss 1,000
      tx('cash', '2025-03-17', 'BUY', 'L', 100, 41), // cost 4,100 + 1,000
      tx('cash', '2025-06-02', 'SELL', 'L', 100, 60),
    ]);
    expect(r.sales[0]).toMatchObject({ gain: 0, deniedLoss: 1000, flags: ['superficial'] });
    expect(r.sales[1]).toMatchObject({ acb: 5100, gain: 900 });
    expect(r).toMatchObject({ capitalGains: 900, capitalLosses: 0, deniedLosses: 1000, needsReview: false });
  });

  it('denies only the part still held: loss × min(sold, bought, held) / sold', () => {
    const r = run([
      tx('cash', '2025-01-02', 'BUY', 'L', 100, 50),
      tx('cash', '2025-04-20', 'BUY', 'L', 40, 30), // in the window
      tx('cash', '2025-05-01', 'SELL', 'L', 100, 30),
    ]);
    // ACB 5,000 + 1,200 = 6,200 for 140; 100 sold: 4,428.57 against 3,000 → loss 1,428.57; 40/100 denied
    expect(r.sales[0].deniedLoss).toBeCloseTo(571.43, 2);
    expect(r.sales[0].gain).toBeCloseTo(-857.14, 2);
  });

  it('a buy-back in a TFSA denies the loss for good', () => {
    const r = run([
      tx('cash', '2025-01-02', 'BUY', 'L', 10, 50),
      tx('cash', '2025-03-03', 'SELL', 'L', 10, 40),
      tx('tfsa', '2025-03-10', 'BUY', 'L', 10, 41),
    ]);
    expect(r.sales[0]).toMatchObject({ gain: 0, deniedLoss: 100, flags: ['superficial-registered'] });
    expect(r.needsReview).toBe(true);
  });

  it('looks into January for a December loss, and lets a loss stand with no buy-back', () => {
    const december = [tx('cash', '2025-01-02', 'BUY', 'D', 10, 50), tx('cash', '2025-12-15', 'SELL', 'D', 10, 40)];
    expect(run(december).capitalLosses).toBe(100);
    expect(run([...december, tx('cash', '2026-01-05', 'BUY', 'D', 10, 39)]).sales[0].deniedLoss).toBe(100);
  });
});

describe('rate helpers', () => {
  it('takes the last rate before a day without one', () => {
    expect(rateOn({ '2025-12-24': 1.37 }, '2025-12-26')).toBe(1.37);
    expect(rateOn({}, '2025-12-26')).toBeNull();
  });

  it('finds the US-dollar trade dates to fetch rates for', () => {
    const t = [
      tx('cash', '2023-05-10', 'BUY', 'A', 1, 1, { currency: 'USD' }),
      tx('tfsa', '2020-05-10', 'BUY', 'A', 1, 1, { currency: 'USD' }),
    ];
    expect(usdTradeRange({ transactions: t, accounts, year: 2025 })).toEqual({ start: '2023-04-30', end: '2025-12-31' });
    expect(usdTradeRange({ transactions: [], accounts, year: 2025 })).toBeNull();
  });
});

describe('the brokerage card in the Investments tab', () => {
  it('shows the year’s sales and puts the totals in the capital gains fields', async () => {
    const { render, screen, fireEvent, within } = await import('@testing-library/react');
    const { TaxCalculatorClient } = await import('@/components/tax/TaxCalculatorClient');
    window.localStorage.clear();
    const y = new Date().getFullYear();
    render(
      <TaxCalculatorClient
        accounts={accounts}
        transactions={[
          tx('cash', `${y - 1}-05-01`, 'BUY', 'AAA', 10, 100),
          tx('cash', `${y}-02-01`, 'SELL', 'AAA', 10, 150),
          tx('cash', `${y - 1}-05-01`, 'BUY', 'BBB', 10, 50),
          tx('cash', `${y}-03-01`, 'SELL', 'BBB', 10, 30),
        ]}
        contributionEntries={[]}
        fxRate={{ rate: 1.4 }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Investments' }));
    const card = within(screen.getByRole('group', { name: 'Sales from your brokerage' }));
    expect(card.getByText('2 sales, non-registered')).toBeInTheDocument();
    fireEvent.click(card.getByRole('button', { name: 'Use these amounts' }));
    expect(card.getByText(/In use above/)).toBeInTheDocument();
    const gains = within(screen.getByRole('group', { name: /Capital gains/ })).getAllByRole('textbox');
    expect(gains.map((input) => input.value).slice(0, 2)).toEqual(['500', '200']);
  });
});
