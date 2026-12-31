import { describe, expect, it } from 'vitest';
import { accountKey, listAccounts } from '@/lib/portfolio/accountFilter';

const items = [
  { brokerageName: 'Questrade', accountName: 'TFSA' },
  { brokerageName: 'Wealthsimple', accountName: 'TFSA' },
  { brokerageName: 'Wealthsimple', accountName: 'Personal' },
  { brokerageName: 'Questrade', accountName: 'TFSA' },
  { brokerageName: 'Manual', accountName: 'GIC' },
];

describe('listAccounts', () => {
  it('lists each account once, broker by broker', () => {
    expect(listAccounts(items).map((a) => a.key)).toEqual([
      'Wealthsimple|Personal',
      'Wealthsimple|TFSA',
      'Questrade|TFSA',
      'Manual|GIC',
    ]);
  });

  it('lists only the chosen broker’s accounts', () => {
    expect(listAccounts(items, 'Questrade').map((a) => a.accountName)).toEqual(['TFSA']);
  });

  it('keeps same-named accounts at two brokers apart', () => {
    expect(accountKey(items[0])).not.toBe(accountKey(items[1]));
  });
});
