import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlanBalancesForm } from '@/components/accounts/PlanBalancesForm';
import { getAccountCategory } from '@/lib/portfolio/accountLabel';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('@/lib/actions/refreshPages', () => ({ clearLoadedPages: () => Promise.resolve() }));

describe("a group plan's accounts", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('saves each balance filled in as an account of the broker', async () => {
    globalThis.fetch = vi.fn(async () => Response.json({ holding: {} }, { status: 201 }));
    render(<PlanBalancesForm brokerage="Example Life" />);
    fireEvent.change(screen.getByLabelText('My RRSP balance'), { target: { value: '5000' } });
    fireEvent.change(screen.getByLabelText('Pension (RPP) balance'), {
      target: { value: '7000.5' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 accounts' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const sent = globalThis.fetch.mock.calls.map(([, options]) => JSON.parse(options.body));
    expect(sent).toEqual([
      expect.objectContaining({
        brokerage: 'Example Life',
        accountName: 'Group RRSP',
        accountType: 'RRSP',
        quantity: 1,
        currentPrice: 5000,
      }),
      expect.objectContaining({
        accountName: 'Pension (RPP)',
        accountType: 'RPP',
        currentPrice: 7000.5,
      }),
    ]);
  });

  it('puts a pension plan in its own group', () => {
    expect(getAccountCategory({ id: 'a', accountType: 'RPP' }, new Set(['a']))).toBe('RPP');
  });
});

describe('an account added by hand', () => {
  it('is shown by the name given to it, not only its type', async () => {
    const { mapManualHoldingRow } = await import('@/lib/portfolio/snapshots');
    const row = (account_name) =>
      mapManualHoldingRow({
        id: 'h',
        brokerage: 'Example Life',
        account_name,
        account_type: 'RRSP',
        ticker: 'GROUP-RRSP',
        quantity: 1,
        current_price: 100,
        currency: 'CAD',
      });
    expect(row('Spousal RRSP').accountName).toBe('Spousal RRSP');
    expect(row('Spousal RRSP').nickname).toBe('Spousal RRSP');
    expect(row('Manual Account').accountName).toBe('RRSP');
  });
});
