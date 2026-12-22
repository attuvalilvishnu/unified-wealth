import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { copyText, filingGroups } from '@/lib/tax/filingLines';
import { TaxCalculatorClient } from '@/components/tax/TaxCalculatorClient';
import { SAMPLE_FX_RATE } from '@/lib/sample/portfolioSample';

// Made-up numbers throughout
const values = {
  employmentIncome: 70000,
  taxDeducted: 14000,
  cppPaid: 3800.5,
  eiPaid: 1000,
  rppContributions: 0,
  unionDues: 0,
  otherIncome: 0,
  rrspContribution: 3000,
  fhsaContribution: 0,
  childCareExpenses: 0,
  wfhClaim: 450,
  spouseTuitionTransfer: 0,
  otherDeductions: 0,
  donations: 200,
  claimSpouse: true,
  spouseNetIncome: 5000,
};
const result = calculateCanadianTax({ taxYear: 2025, province: 'ON', ...values, wfhExpenses: values.wfhClaim });

describe('the numbers for filing software', () => {
  it('puts the T4 by box and the rest by return line, leaving out what is 0', () => {
    const { groups } = filingGroups(values, result);
    expect(groups.map((g) => g.id)).toEqual(['t4', 'deductions']);
    const t4 = groups[0].rows.map((r) => [r.where, r.amount]);
    expect(t4).toEqual([
      ['Box 14', 70000],
      ['Box 22', 14000],
      ['Box 16 + 16A', 3800.5],
      ['Box 18', 1000],
    ]);
    const lines = groups[1].rows.map((r) => r.where);
    expect(lines).toEqual(['Line 20800', 'Line 22900', 'Line 34900', 'Spouse’s line 23600']);
  });

  it('leaves the spouse out unless the spouse amount is claimed', () => {
    const { groups } = filingGroups({ ...values, claimSpouse: false }, result);
    expect(groups[1].rows.map((r) => r.id)).not.toContain('spouse');
  });

  it('ends with the totals to check, refund or balance owing by its line', () => {
    const { check } = filingGroups(values, result);
    expect(check.map((r) => r.where)).toEqual([
      'Line 15000',
      'Line 26000',
      'Line 43500',
      result.refundOrOwing >= 0 ? 'Line 48400' : 'Line 48500',
    ]);
    expect(check[0].amount).toBe(result.grossIncome);
    expect(check[3].amount).toBe(Math.abs(result.refundOrOwing));
  });

  it('copies only the number', () => {
    expect(copyText(3800.5)).toBe('3800.50');
    expect(copyText('')).toBe('0.00');
    expect(copyText(-5)).toBe('0.00');
  });
});

describe('the Lines window with nothing entered', () => {
  it('says what to do first, without rows of zeros', async () => {
    const { FilingHelperModal } = await import('@/components/tax/FilingHelperModal');
    const empty = calculateCanadianTax({ taxYear: 2025, province: 'ON' });
    render(<FilingHelperModal taxYear={2025} values={{}} result={empty} onClose={() => {}} />);
    expect(screen.getByText(/Nothing entered for 2025 yet/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'To check at the end' })).toBeNull();
  });
});

describe('the Lines window on the tax page', () => {
  const year = new Date().getFullYear();
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('opens from the header, copies a number, and leaves the summary as it is', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{
          [String(year)]: { employmentIncome: '70000', taxDeducted: '14000', donations: '200', updatedAt: 1 },
        }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: `Copy the ${year} numbers to your filing software` }));
    const dialog = within(screen.getByRole('dialog', { name: `Copy to your filing software · ${year}` }));
    expect(dialog.getByText(/can’t file with CRA/)).toBeInTheDocument();
    const t4 = within(dialog.getByRole('region', { name: 'Your T4 slip' }));
    expect(t4.getByText('Box 14')).toBeInTheDocument();
    fireEvent.click(t4.getByRole('button', { name: 'Copy Employment income' }));
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('70000.00'));
    expect(within(dialog.getByRole('region', { name: 'Deductions and credits' })).getByText('Line 34900')).toBeInTheDocument();
    // The checks have no copy buttons.
    expect(within(dialog.getByRole('region', { name: 'To check at the end' })).queryAllByRole('button')).toHaveLength(0);
  });
});
