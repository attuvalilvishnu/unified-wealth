import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AccountsView } from '@/components/accounts/AccountsView';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { buildContributionRoom } from '@/lib/portfolio/contributionLimits';
import { buildRegisteredContributions, getContributionYear } from '@/lib/portfolio/contributions';
import { isSpousalRrspItem, spousalRrspFromDrafts } from '@/lib/portfolio/spousalRrsp';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

describe('spousal RRSPs from the Tax page', () => {
  it('takes the marked accounts of every year, and the amount paid for the year shown', () => {
    const serverDrafts = {
      2025: { spousalAccounts: ['a', 'b'], spousalPaid: '4000', updatedAt: 1 },
      2026: { spousalAccounts: ['!b'], spousalPaid: '2500', updatedAt: 5 },
    };
    expect(spousalRrspFromDrafts({ serverDrafts, year: 2026 })).toEqual({ marked: ['a'], paidForSpouse: 2500 });
    expect(spousalRrspFromDrafts({ serverDrafts, year: 2025 })).toEqual({ marked: ['a', 'b'], paidForSpouse: 4000 });
  });

  it('takes this browser’s copy of a year when it is newer', () => {
    const serverDrafts = { 2026: { spousalPaid: '2500', updatedAt: 5 } };
    expect(spousalRrspFromDrafts({ serverDrafts, localDrafts: { 2026: { spousalPaid: '3000', updatedAt: 9 } }, year: 2026 }).paidForSpouse).toBe(3000);
    expect(spousalRrspFromDrafts({ serverDrafts, localDrafts: { 2026: { spousalPaid: '3000', updatedAt: 2 } }, year: 2026 }).paidForSpouse).toBe(2500);
    expect(spousalRrspFromDrafts({ year: 2026 })).toEqual({ marked: [], paidForSpouse: 0 });
  });

  it('knows a spousal RRSP by its name or by its mark', () => {
    expect(isSpousalRrspItem({ id: 'x', accountType: 'RRSP', accountName: 'Spousal RRSP' })).toBe(true);
    expect(isSpousalRrspItem({ id: 'x', accountType: 'RRSP', accountName: 'RRSP' }, ['x'])).toBe(true);
    expect(isSpousalRrspItem({ id: 'x', accountType: 'RRSP', accountName: 'RRSP' }, ['y'])).toBe(false);
  });

  it('counts what was paid into the spouse’s spousal RRSP in the RRSP room', () => {
    const contributions = buildRegisteredContributions({
      accounts: [{ id: 'r', brokerageName: 'QT', accountName: 'RRSP', accountType: 'RRSP' }],
      transactions: [{ id: 't', accountId: 'r', transactionType: 'CONTRIBUTION', totalAmount: 6000, currency: 'CAD', transactionDate: '2026-06-01' }],
    });
    const rrsp = (extra) =>
      buildContributionRoom({
        contributions,
        today: new Date('2026-12-15T12:00:00Z'),
        overrides: { 2026: { RRSP: 10000 } },
        rrspPaidForSpouse: extra,
      }).find((row) => row.accountType === 'RRSP');
    expect(rrsp(0)).toMatchObject({ contributed: 6000, remaining: 4000, paidForSpouse: 0 });
    expect(rrsp(5000)).toMatchObject({ contributed: 11000, remaining: 0, overContributed: 1000, paidForSpouse: 5000 });
  });
});

describe('the RRSP room on the Accounts page', () => {
  const today = new Date().toISOString().slice(0, 10);
  const year = getContributionYear(today, 'RRSP');
  const account = (id, accountName) => ({
    id, brokerageName: 'Questrade', accountType: 'RRSP', accountName, currency: 'CAD', cashBalance: 10, totalBalance: 110,
  });
  const deposit = (id, accountId, totalAmount) => ({
    id, accountId, brokerageName: 'Questrade', transactionType: 'CONTRIBUTION', totalAmount, currency: 'CAD', transactionDate: today,
  });

  it('leaves out the spousal RRSP in the member’s name and counts what they paid into their spouse’s', () => {
    window.localStorage.setItem('uw_contribution_room_overrides', JSON.stringify({ [year]: { RRSP: 20000 } }));
    try {
      render(
        <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
          <AccountsView
            accounts={[account('own', 'RRSP'), account('sp', 'Spousal RRSP')]}
            holdings={[]}
            transactions={[deposit('a', 'own', 3000), deposit('b', 'sp', 7000)]}
            taxDrafts={{ [year]: { spousalPaid: '2000', updatedAt: 1 } }}
            fxRate={{ rate: 1.4 }}
          />
        </PreferencesProvider>
      );
      const rrsp = within(screen.getByLabelText('RRSP contribution summary'));
      // 3,000 of their own and 2,000 into the spouse's: 15,000 left of 20,000
      expect(rrsp.getByText(/\$5,000\.00 \/ \$20,000\.00/)).toBeInTheDocument();
      expect(rrsp.getByText(/\$15,000\.00/)).toBeInTheDocument();
      expect(rrsp.getByText(/Includes the \$2,000\.00 you paid into your spouse/)).toBeInTheDocument();
      expect(rrsp.getByText(/Leaves out the \$7,000\.00 paid into your spousal RRSP/)).toBeInTheDocument();
    } finally {
      window.localStorage.clear();
    }
  });
});
