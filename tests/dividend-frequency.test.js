import { expect, it } from 'vitest';
import { dividendFrequency } from '@/lib/market/dividendFrequency';

const NOW = Date.parse('2026-12-31T12:00:00Z');
const paid = (...dates) => dates.map((date) => ({ date, amount: 0.1 }));

it('reads how often a stock or fund pays from the gaps between payments', () => {
  // A fund that pays mid-month and at month end.
  expect(
    dividendFrequency(
      paid('2026-09-29', '2026-10-15', '2026-10-30', '2026-11-13', '2026-11-30', '2026-12-15'),
      NOW,
    ),
  ).toBe('Twice a month');
  expect(
    dividendFrequency(
      paid('2026-07-31', '2026-08-31', '2026-09-30', '2026-10-30', '2026-11-30'),
      NOW,
    ),
  ).toBe('Monthly');
  expect(
    dividendFrequency(
      paid('2025-12-30', '2026-03-26', '2026-06-25', '2026-09-24', '2026-12-30'),
      NOW,
    ),
  ).toBe('Quarterly');
  expect(dividendFrequency(paid('2025-06-10', '2025-12-10', '2026-06-10', '2026-12-10'), NOW)).toBe(
    'Twice a year',
  );
  expect(dividendFrequency(paid('2024-05-01', '2025-05-01', '2026-05-01'), NOW)).toBe('Yearly');
});

it('one odd extra payment does not change the answer', () => {
  // Quarterly, with a special payment in between.
  expect(
    dividendFrequency(
      paid('2025-12-30', '2026-03-26', '2026-06-25', '2026-08-01', '2026-09-24', '2026-12-30'),
      NOW,
    ),
  ).toBe('Quarterly');
});

it('says nothing without enough recent payments', () => {
  expect(dividendFrequency([], NOW)).toBeNull();
  expect(dividendFrequency(null, NOW)).toBeNull();
  expect(dividendFrequency(paid('2026-11-12'), NOW)).toBeNull();
  // Stopped paying: the last one was over 15 months ago.
  expect(dividendFrequency(paid('2024-03-01', '2024-06-01', '2024-09-01'), NOW)).toBeNull();
  // A payment dated after today is not counted.
  expect(dividendFrequency(paid('2026-11-12', '2027-02-12'), NOW)).toBeNull();
});

it('replaces a yield far off the payments, as from a dividend in another currency', async () => {
  const { checkedDividendYield } = await import('@/lib/market/dividendFrequency');
  const paid = (...rows) => rows.map(([date, amount]) => ({ date, amount }));
  // Four quarters of $0.28 at a $65.21 price is about 1.7%; Yahoo said 9,067%.
  const quarters = paid(
    ['2026-03-30', 0.28],
    ['2026-06-29', 0.28],
    ['2026-09-29', 0.28],
    ['2026-12-15', 0.28],
  );
  expect(checkedDividendYield(9067.63, quarters, 65.21, NOW)).toBeCloseTo(1.72, 2);
  // Close enough to the payments: Yahoo's figure stays.
  expect(checkedDividendYield(1.9, quarters, 65.21, NOW)).toBe(1.9);
  // No payments to check against: an impossible figure is dropped, a plausible one kept.
  expect(checkedDividendYield(9067.63, [], 65.21, NOW)).toBeNull();
  expect(checkedDividendYield(3.1, [], 65.21, NOW)).toBe(3.1);
  // No Yahoo figure: the payments' own yield.
  expect(checkedDividendYield(null, quarters, 65.21, NOW)).toBeCloseTo(1.72, 2);
  // Payments over a year old do not count.
  expect(checkedDividendYield(null, paid(['2024-01-01', 1]), 50, NOW)).toBeNull();
});

it('a new fund with one payment: its yield from the fund page frequency, never 0%', async () => {
  const { checkedDividendYield } = await import('@/lib/market/dividendFrequency');
  const once = [{ date: '2026-12-30', amount: 0.036 }];
  // $0.036 a month at $9.70 is about 4.45%
  expect(checkedDividendYield(0, once, 9.7, NOW, 'Monthly')).toBeCloseTo(4.45, 2);
  // Without the frequency it cannot tell: no yield rather than 0%
  expect(checkedDividendYield(0, once, 9.7, NOW)).toBeNull();
  // No payments: Yahoo's 0% stays
  expect(checkedDividendYield(0, [], 9.7, NOW)).toBe(0);
});

it('a one-off special payment does not lift the yield', async () => {
  const { checkedDividendYield } = await import('@/lib/market/dividendFrequency');
  // SSNLF's last year: $0.28 a quarter, and one $3.46 special in September.
  const rows = [
    ['2025-12-29', 0.4254],
    ['2026-03-30', 0.2796],
    ['2026-06-29', 0.2811],
    ['2026-09-29', 3.4581],
  ].map(([date, amount]) => ({ date, amount }));
  // The usual $0.28 four times a year at $65.21: about 1.7%, not the 6.16% the total makes.
  const shown = checkedDividendYield(9067.63, rows, 65.21, NOW);
  expect(shown).toBeGreaterThan(1.5);
  expect(shown).toBeLessThan(2.5);
});
