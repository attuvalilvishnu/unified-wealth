import { describe, expect, it } from 'vitest';
import { buildValueHistory } from '@/lib/portfolio/valueHistory';

const account = (id, cashBalance = 0) => ({ id, accountType: 'RRSP', currency: 'CAD', cashBalance });
const holding = (accountId, ticker, quantity) => ({ accountId, ticker, quantity });
const tx = (accountId, transactionType, totalAmount, transactionDate, extra = {}) => ({
  id: `${accountId}${transactionType}${transactionDate}${totalAmount}`,
  accountId, transactionType, totalAmount, transactionDate, currency: 'CAD', quantity: 0, ...extra,
});
const flat = (close, splits = []) => ({
  currency: 'CAD', splits, history: [{ date: '2025-01-01', close }],
});
const build = (input) => {
  const list = buildValueHistory({
    fxRate: 1.4, endDate: '2025-03-31', stepDays: 1, ...input,
  });
  return (date) => list.find((point) => point.date === date);
};

describe('buildValueHistory', () => {
  it('values each day with what was held and the closing price of that day', () => {
    const on = build({
      accounts: [account('a', 100)],
      holdings: [holding('a', 'X', 5)],
      prices: {
        X: {
          currency: 'CAD',
          history: [{ date: '2025-01-01', close: 10 }, { date: '2025-02-01', close: 20 }],
        },
      },
      transactions: [
        tx('a', 'CONTRIBUTION', 100, '2025-01-10'),
        tx('a', 'BUY', -100, '2025-01-15', { ticker: 'X', quantity: 10 }),
        tx('a', 'SELL', 100, '2025-02-10', { ticker: 'X', quantity: -5 }),
      ],
    });
    expect(on('2025-01-10')).toMatchObject({ valueCad: 100, netDepositsCad: 100 });
    expect(on('2025-01-20').valueCad).toBe(100);
    expect(on('2025-02-05').valueCad).toBe(200);
    expect(on('2025-03-31')).toMatchObject({ valueCad: 200, netDepositsCad: 100 });
  });

  it('adjusts older quantities for share splits', () => {
    const on = build({
      accounts: [account('a')],
      holdings: [holding('a', 'X', 8)],
      prices: { X: flat(10, [{ date: '2025-02-01', ratio: 8 }]) },
      transactions: [
        tx('a', 'CONTRIBUTION', 80, '2025-01-10'),
        tx('a', 'BUY', -80, '2025-01-10', { ticker: 'X', quantity: 1 }),
      ],
    });
    expect(on('2025-01-20')).toMatchObject({ valueCad: 80, netDepositsCad: 80 });
  });

  it('brings in holdings on the day they were transferred in', () => {
    const on = build({
      accounts: [account('a')],
      holdings: [holding('a', 'X', 11)],
      prices: { X: flat(10) },
      transactions: [
        tx('a', 'CONTRIBUTION', 10, '2025-01-10'),
        tx('a', 'BUY', -10, '2025-01-10', { ticker: 'X', quantity: 1 }),
        tx('a', 'TRANSFER_IN', 100, '2025-02-10'),
      ],
    });
    expect(on('2025-02-09')).toMatchObject({ valueCad: 10, netDepositsCad: 10 });
    expect(on('2025-02-10')).toMatchObject({ valueCad: 110, netDepositsCad: 110 });
  });

  it('tells cash that was moved out from holdings that were moved out', () => {
    const on = build({
      accounts: [account('a')],
      holdings: [holding('a', 'X', 2)],
      prices: { X: flat(10) },
      transactions: [
        tx('a', 'CONTRIBUTION', 100, '2025-01-10'),
        tx('a', 'BUY', -100, '2025-01-10', { ticker: 'X', quantity: 10 }),
        tx('a', 'SELL', 50, '2025-02-01', { ticker: 'X', quantity: -5 }),
        tx('a', 'INTERNAL_CASH_TRANSFER_OUT', -50, '2025-02-03'),
        tx('a', 'INTERNAL_CASH_TRANSFER_OUT', -30, '2025-03-10'),
      ],
    });
    expect(on('2025-02-02')).toMatchObject({ valueCad: 100, netDepositsCad: 100 });
    expect(on('2025-02-03')).toMatchObject({ valueCad: 50, netDepositsCad: 50 });
    expect(on('2025-03-10')).toMatchObject({ valueCad: 20, netDepositsCad: 20 });
  });

  it('counts holdings from before the records as put in at the start', () => {
    const on = build({
      accounts: [account('a')],
      holdings: [holding('a', 'X', 4)],
      prices: { X: flat(10) },
      transactions: [tx('a', 'DIVIDEND', 0, '2025-01-10')],
    });
    expect(on('2025-01-10')).toMatchObject({ valueCad: 40, netDepositsCad: 40 });
  });

  it('keeps the value steady while money moves between brokerages', () => {
    const on = build({
      accounts: [account('old'), account('new', 1000)],
      holdings: [],
      prices: {},
      transactions: [
        tx('old', 'CONTRIBUTION', 1000, '2025-01-10'),
        tx('old', 'TRANSFER', 0, '2025-02-10'),
        tx('new', 'CONTRIBUTION', 1000, '2025-02-13', { description: '146.16 TRANSFER' }),
      ],
    });
    for (const date of ['2025-02-09', '2025-02-10', '2025-02-12', '2025-02-13', '2025-03-31']) {
      expect(on(date)).toMatchObject({ valueCad: 1000, netDepositsCad: 1000 });
    }
  });
});
