import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { buildT1 } from '@/lib/tax/t1Return';
import { TaxCalculatorClient } from '@/components/tax/TaxCalculatorClient';

const tax = (input) => calculateCanadianTax({ taxYear: 2025, province: 'ON', ...input });
const lineOf = (t1, number) => t1.steps.flatMap((step) => step.lines).find((row) => row.line === number);

describe('pension income splitting (Form T1032)', () => {
  it('deducts the split on line 21000, at most half the eligible pension', () => {
    const r = tax({ pensionIncome: 40000, pensionSplitOut: 30000 });
    expect(r.pensionSplitOut).toBe(20000);
    expect(r.netIncome).toBe(20000);
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values: {}, result: r });
    expect(lineOf(t1, '21000').amount).toBe(20000);
  });

  it('splits RRIF payments only at 65 or older', () => {
    expect(tax({ rrifIncome: 40000, pensionSplitOut: 20000 }).pensionSplitOut).toBe(0);
    expect(tax({ rrifIncome: 40000, age65: true, pensionSplitOut: 20000 }).pensionSplitOut).toBe(20000);
  });

  it('adds the split to the receiver’s line 11600, with the pension amount on what counts', () => {
    const r = tax({ pensionSplitIn: 15000 });
    expect(r.pensionSplitIn).toBe(15000);
    expect(r.grossIncome).toBe(15000);
    expect(r.parts.pensionAmount).toBe(2000);
    expect(tax({ pensionSplitIn: 15000, pensionSplitInEligible: 0 }).parts.pensionAmount).toBe(0);
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values: {}, result: r });
    expect(lineOf(t1, '11600').amount).toBe(15000);
  });

  it('leaves the transferor the pension amount on what they keep', () => {
    expect(tax({ pensionIncome: 3000, pensionSplitOut: 1500 }).parts.pensionAmount).toBe(1500);
  });

  it('lowers the tax of the two together when the incomes are far apart', () => {
    const high = { pensionIncome: 120000, age65: true };
    const low = { age65: true };
    const before = tax(high).totalTax + tax(low).totalTax;
    const after = tax({ ...high, pensionSplitOut: 60000 }).totalTax + tax({ ...low, pensionSplitIn: 60000 }).totalTax;
    expect(after).toBeLessThan(before - 5000);
  });
});

describe('pension splitting with a linked spouse', () => {
  it('suggests the split that leaves the two of them the least tax, and fills it in', async () => {
    const year = String(new Date().getFullYear());
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) =>
        url === '/api/tax/spouse'
          ? {
              ok: true,
              json: async () => ({
                available: true,
                link: { status: 'accepted', role: 'asked', spouseId: 'b' },
                spouse: { name: 'Arunima', drafts: { [year]: { province: 'ON', incomeSlips: { age65: true } } } },
              }),
            }
          : { ok: true, json: async () => ({}) }
      )
    );
    window.localStorage.clear();
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={{ rate: 1.4 }}
        initialSavedDrafts={{
          [year]: { province: 'ON', noT4: true, incomeSlips: { pensionIncome: '100000', age65: true }, updatedAt: 1 },
        }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    const group = () => screen.getByRole('group', { name: 'Pension splitting' });
    await waitFor(() => expect(within(group()).getByRole('status')).toHaveTextContent(/Giving Arunima \$/));
    // Close to half: the age amount's income test moves the best point a little below 50%.
    const suggested = within(group()).getByRole('status').textContent.match(/Giving Arunima \$([\d,]+)\.00/)[1];
    expect(Number(suggested.replace(/,/g, ''))).toBeGreaterThanOrEqual(40000);
    expect(Number(suggested.replace(/,/g, ''))).toBeLessThanOrEqual(50000);
    fireEvent.click(within(group()).getByRole('button', { name: /^Use/ }));
    expect(within(group()).getByDisplayValue(suggested)).toBeTruthy();
    expect(within(group()).queryByRole('status')).toBeNull();
    vi.unstubAllGlobals();
  });
});
