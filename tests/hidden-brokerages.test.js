import { describe, expect, it } from 'vitest';
import {
  normalizeHiddenBrokerages,
  snapshotWithout,
  withoutHidden,
} from '@/lib/portfolio/hiddenBrokerages';

const accounts = [
  { id: 'ws', brokerageName: 'Wealthsimple' },
  { id: 'mm', brokerageName: 'Moomoo' },
];
const holdings = [
  { id: 'h1', accountId: 'ws', brokerageName: 'Wealthsimple' },
  { id: 'h2', accountId: 'mm', brokerageName: 'Moomoo' },
  { id: 'm1', accountId: 'manual-x', brokerageName: 'Moomoo' },
];
const split = {
  snapshotDate: '2026-12-28',
  totalValueCad: 1000,
  totalValueUsd: 700,
  totalInvestedCad: 900,
  totalCashCad: 100,
  netDepositsCad: 800,
  byBrokerage: {
    Wealthsimple: {
      valueCad: 750,
      valueUsd: 525,
      investedCad: 700,
      cashCad: 50,
      netDepositsCad: 600,
    },
    Moomoo: { valueCad: 250, valueUsd: 175, investedCad: 200, cashCad: 50, netDepositsCad: 200 },
  },
};
const older = { snapshotDate: '2026-12-01', totalValueCad: 950, byBrokerage: null };

describe('hidden brokerages', () => {
  it('cleans the list', () => {
    expect(normalizeHiddenBrokerages([' Moomoo ', 'Moomoo', '', null])).toEqual(['Moomoo']);
    expect(normalizeHiddenBrokerages('Moomoo')).toEqual([]);
  });

  it('takes a hidden brokerage out of a value split by brokerage', () => {
    expect(snapshotWithout(split, ['Moomoo'])).toMatchObject({
      totalValueCad: 750,
      totalValueUsd: 525,
      totalInvestedCad: 700,
      totalCashCad: 50,
      netDepositsCad: 600,
    });
    expect(snapshotWithout(older, ['Moomoo'])).toBe(older);
  });

  it('leaves its accounts, holdings (manual ones too) and share of the history out', () => {
    const shown = withoutHidden({ accounts, holdings, snapshots: [older, split] }, ['Moomoo']);
    expect(shown.accounts.map((a) => a.id)).toEqual(['ws']);
    expect(shown.holdings.map((h) => h.id)).toEqual(['h1']);
    expect(shown.hiddenAccountIds).toEqual(new Set(['mm']));
    expect(shown.snapshots.map((s) => [s.totalValueCad, s.split])).toEqual([
      [950, false],
      [750, true],
    ]);
    expect(shown.historyIncludesHidden).toBe(true);
    // Each brokerage's part is not sent to the pages
    expect(shown.snapshots[1].byBrokerage).toBeUndefined();
  });

  it('changes nothing when none is hidden', () => {
    const shown = withoutHidden({ accounts, holdings, snapshots: [split] }, []);
    expect(shown.accounts).toHaveLength(2);
    expect(shown.holdings).toHaveLength(3);
    expect(shown.snapshots[0].totalValueCad).toBe(1000);
  });
});

describe('Settings brokerages from statements and by hand', () => {
  it('lists each one not linked through SnapTrade, once', async () => {
    const { otherBrokerages } = await import('@/lib/portfolio/settingsData');
    const rows = otherBrokerages(
      [{ brokerage_name: 'Wealthsimple' }],
      [
        { brokerage_connection_id: 'c1', brokerage_name: 'Wealthsimple' },
        { brokerage_connection_id: null, brokerage_name: 'Wealthsimple' },
        { brokerage_connection_id: null, brokerage_name: 'CIBC', updated_at: '2026-12-01' },
        { brokerage_connection_id: null, brokerage_name: 'CIBC', updated_at: '2026-12-20' },
      ],
      [{ brokerage: 'Pension', updated_at: '2026-11-01' }],
    );
    expect(rows.map((r) => [r.brokerageName, r.provider, r.lastSyncedAt, r.accountCount])).toEqual([
      ['CIBC', 'statements', '2026-12-20', 2],
      ['Pension', 'manual', '2026-11-01', 0],
    ]);
  });
});
