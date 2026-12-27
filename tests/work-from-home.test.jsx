import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { calculateWorkFromHome, readWorkFromHome } from '@/lib/tax/workFromHome';
import { carryOverItems, carryOverYear, itemsStillToCopy } from '@/lib/tax/carryOver';
import { TaxCalculatorClient } from '@/components/tax/TaxCalculatorClient';
import { SAMPLE_ACCOUNTS, SAMPLE_FX_RATE, SAMPLE_TRANSACTIONS } from '@/lib/sample/portfolioSample';

describe('work from home rules', () => {
  it('counts the work share of the home bills, plus supplies in full', () => {
    const r = calculateWorkFromHome({
      homeArea: '1000',
      workArea: '100',
      onlyForWork: true,
      months: '12',
      rent: '24000',
      electricity: '1200',
      internet: '800',
      supplies: '150',
    });
    expect(r.share).toBeCloseTo(0.1, 6);
    expect(r.homeCosts).toBe(26000);
    expect(r.homeClaimed).toBe(2600);
    expect(r.total).toBe(2750);
  });

  it('takes only the work hours of a shared space, and only the months at home', () => {
    const r = calculateWorkFromHome({
      homeArea: '800',
      workArea: '200',
      onlyForWork: false,
      hoursPerWeek: '42',
      months: '6',
      rent: '12000',
    });
    // 25% of the space × 42 of 168 hours = 6.25%; half a year of rent = 6,000
    expect(r.share).toBeCloseTo(0.0625, 6);
    expect(r.homeCosts).toBe(6000);
    expect(r.total).toBe(375);
  });

  it('claims nothing without a home size, and never more than the whole home', () => {
    expect(calculateWorkFromHome({ workArea: '100', rent: '10000' }).total).toBe(0);
    expect(calculateWorkFromHome({ homeArea: '100', workArea: '500', rent: '1000' }).share).toBe(1);
  });

  it('cleans saved inputs', () => {
    const saved = readWorkFromHome({ homeArea: 900, onlyForWork: false, junk: 'x' });
    expect(saved.homeArea).toBe('900');
    expect(saved.onlyForWork).toBe(false);
    expect(saved.junk).toBeUndefined();
    expect(readWorkFromHome(null).months).toBe('12');
  });
});

describe('work from home on the tax page', () => {
  beforeEach(() => window.localStorage.clear());

  const renderPage = (drafts = {}) =>
    render(
      <TaxCalculatorClient
        accounts={SAMPLE_ACCOUNTS}
        transactions={SAMPLE_TRANSACTIONS}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={drafts}
      />
    );

  it('works the claim out from the inputs, and keeps the typed amount for when it switches back', () => {
    const year = String(new Date().getFullYear());
    renderPage({ [year]: { employmentIncome: '90000', wfhExpenses: '1600', updatedAt: 1 } });
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    expect(screen.getByDisplayValue('1,600')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Calculate' }));
    fireEvent.change(screen.getByLabelText('Home size'), { target: { value: '1000' } });
    fireEvent.change(screen.getByLabelText('Work space size'), { target: { value: '100' } });
    // The work from home calculator's rent (the ON-BEN group has one too)
    const wfh = screen.getByRole('group', { name: 'Work from home' });
    fireEvent.change(within(wfh).getByLabelText(/^Rent(?!al)/), { target: { value: '24000' } });
    expect(screen.getAllByText('$2,400.00').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    expect(screen.getByDisplayValue('1,600')).toBeTruthy();
  });

  it('opens a saved year in calculate mode with its inputs', () => {
    const year = String(new Date().getFullYear());
    renderPage({
      [year]: {
        employmentIncome: '90000',
        wfhMode: 'calculate',
        wfhCalc: { homeArea: '1200', workArea: '120', months: '12', heat: '1000', supplies: '50' },
        updatedAt: 1,
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    expect(screen.getByDisplayValue('1200')).toBeTruthy();
    expect(screen.getAllByText('$150.00').length).toBeGreaterThan(0);
  });
});

describe('copy from an earlier year', () => {
  let fetchMock;
  // What was sent to the account; the spouse link is only read
  const saves = () => fetchMock.mock.calls.filter(([url]) => url === '/api/profile');
  beforeEach(() => {
    window.localStorage.clear();
    vi.useFakeTimers();
    fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('picks the latest earlier year with something to copy, and leaves T4 and RRSP alone', () => {
    const drafts = {
      2023: { donations: '100' },
      2024: { employmentIncome: '80000' },
      2025: { wfhExpenses: '1500', childCareExpenses: '3000', rrspContribution: '5000', claimSpouse: true, spouseNetIncome: '0' },
    };
    expect(carryOverYear(drafts, 2026)).toBe(2025);
    expect(carryOverYear(drafts, 2025)).toBe(2023);
    expect(carryOverYear(drafts, 2023)).toBe(null);
    const items = carryOverItems(drafts[2025]);
    expect(items.map((i) => i.id)).toEqual(['wfh', 'childCareExpenses', 'spouse']);
    expect(items[0].values).toEqual({ wfhMode: 'amount', wfhExpenses: '1500' });
  });

  it('offers the calculator inputs when that year used them', () => {
    const [wfh] = carryOverItems({ wfhMode: 'calculate', wfhExpenses: '999', wfhCalc: { homeArea: '1000', workArea: '100', rent: '20000' } });
    expect(wfh.amount).toBe(2000);
    expect(wfh.values.wfhMode).toBe('calculate');
    expect(wfh.values.wfhCalc.homeArea).toBe('1000');
  });

  it('copies only the ticked amounts and leaves the rest', () => {
    const year = new Date().getFullYear();
    render(
      <TaxCalculatorClient
        accounts={SAMPLE_ACCOUNTS}
        transactions={SAMPLE_TRANSACTIONS}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{
          [String(year - 1)]: { wfhExpenses: '2345', donations: '400', updatedAt: 1 },
          [String(year)]: { employmentIncome: '90000', donations: '75', updatedAt: 2 },
        }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    fireEvent.click(screen.getByRole('button', { name: `Copy from ${year - 1}` }));
    const dialog = screen.getByRole('dialog', { name: `Copy from ${year - 1}` });
    expect(dialog).toHaveTextContent('Work from home');
    expect(dialog).toHaveTextContent('Donations');
    fireEvent.click(screen.getByRole('checkbox', { name: /Donations/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy 1' }));
    expect(screen.queryByRole('dialog', { name: `Copy from ${year - 1}` })).toBeNull();
    expect(screen.getByDisplayValue('2,345')).toBeTruthy();
    expect(screen.getByDisplayValue('75')).toBeTruthy();
    expect(screen.getByText(`Copied work from home from ${year - 1}. Check they still apply for ${year}.`)).toBeTruthy();
  });

  it('offers only what is not already in this year', () => {
    const items = carryOverItems({ wfhExpenses: '1500', donations: '400', claimSpouse: true, spouseNetIncome: '0' });
    const left = itemsStillToCopy(items, { wfhMode: 'amount', wfhExpenses: '1500.00', donations: '0', claimSpouse: true, spouseNetIncome: '0' });
    expect(left.map((i) => i.id)).toEqual(['donations']);
  });

  it('lists everything, with the spouse amount unticked and what is already in greyed out', () => {
    const year = new Date().getFullYear();
    render(
      <TaxCalculatorClient
        accounts={SAMPLE_ACCOUNTS}
        transactions={SAMPLE_TRANSACTIONS}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{
          [String(year - 1)]: { wfhExpenses: '2345', donations: '400', claimSpouse: true, spouseNetIncome: '1200', updatedAt: 1 },
          [String(year)]: { employmentIncome: '90000', donations: '400', updatedAt: 2 },
        }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    fireEvent.click(screen.getByRole('button', { name: `Copy from ${year - 1}` }));
    const dialog = screen.getByRole('dialog', { name: `Copy from ${year - 1}` });
    const box = (name) => within(dialog).getByRole('checkbox', { name });
    expect(box(/Work from home/)).toBeChecked();
    expect(box(/I claim the spouse or common-law partner amount/)).not.toBeChecked();
    expect(box(/Donations/)).toBeDisabled();
    expect(dialog).toHaveTextContent(`Already in ${year}`);
    fireEvent.click(box(/I claim the spouse/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy 2' }));
    expect(screen.getByText(`Copied work from home and spouse amount from ${year - 1}. Check they still apply for ${year}.`)).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /I claim the spouse/ })).toBeChecked();
  });

  it('greys out the button once everything is copied', () => {
    const year = new Date().getFullYear();
    render(
      <TaxCalculatorClient
        accounts={SAMPLE_ACCOUNTS}
        transactions={SAMPLE_TRANSACTIONS}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{ [String(year - 1)]: { wfhExpenses: '2345', donations: '400', updatedAt: 1 } }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    fireEvent.click(screen.getByRole('button', { name: `Copy from ${year - 1}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy 2' }));
    expect(screen.getByRole('button', { name: `Copied from ${year - 1}` })).toBeDisabled();
    // Changing one back turns it on again, with only that one to copy
    fireEvent.change(screen.getByDisplayValue('400'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: `Copy from ${year - 1}` }));
    const dialog = screen.getByRole('dialog', { name: `Copy from ${year - 1}` });
    expect(within(dialog).getByRole('checkbox', { name: /Donations/ })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: /Work from home/ })).toBeDisabled();
  });

  it('offers to save the copied calculator inputs, in a year saved before the calculator', () => {
    const year = new Date().getFullYear();
    const saved = {
      province: 'ON', employmentIncome: '', taxDeducted: '', cppPaid: '', eiPaid: '',
      rppContributions: '0', unionDues: '0', childCareExpenses: '0', wfhExpenses: '0',
      spouseTuitionTransfer: '0', otherDeductions: '0', donations: '0', otherIncome: '0',
      whatIfExtraRrsp: 0, t4Slips: [], claimSpouse: false, spouseNetIncome: '0', updatedAt: 2,
    };
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{
          [String(year - 1)]: { wfhMode: 'calculate', wfhCalc: { homeArea: '1000', workArea: '100', rent: '20000' }, updatedAt: 1 },
          [String(year)]: { ...saved, rrspContribution: '0', fhsaContribution: '0' },
        }}
      />
    );
    const saveIcon = () => screen.getByRole('button', { name: /(Save to|Saved in) your account/ });
    expect(saveIcon()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    fireEvent.click(screen.getByRole('button', { name: `Copy from ${year - 1}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy 1' }));
    // Kept on this device only, until the save button on the page is pressed
    act(() => vi.advanceTimersByTime(5000));
    expect(saves()).toHaveLength(0);
    expect(saveIcon()).toHaveAccessibleName('Save to your account');
    expect(saveIcon()).toBeEnabled();
  });

  it('has nothing to save for a year only looked at', () => {
    render(
      <TaxCalculatorClient
        accounts={SAMPLE_ACCOUNTS}
        transactions={SAMPLE_TRANSACTIONS}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{}}
      />
    );
    expect(screen.getByRole('button', { name: 'Saved in your account' })).toBeDisabled();
  });

  it('sends every year to the account only when the save button is pressed', async () => {
    const year = new Date().getFullYear();
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{
          [String(year - 1)]: { employmentIncome: '70000', updatedAt: 1 },
          [String(year)]: { employmentIncome: '90000', donations: '0', updatedAt: 1 },
        }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    fireEvent.change(screen.getByLabelText(/^Donations/), { target: { value: '250' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close numbers' }));
    expect(saves()).toHaveLength(0);
    // The change is kept on the device
    expect(JSON.parse(window.localStorage.getItem('uw_tax_calculator_drafts_v1'))[String(year)].donations).toBe('250');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save to your account' }));
    });
    expect(saves()).toHaveLength(1);
    const sent = JSON.parse(saves()[0][1].body).taxDrafts;
    expect(sent[String(year)].donations).toBe('250');
    expect(sent[String(year - 1)].employmentIncome).toBe('70000');
    expect(screen.getByRole('button', { name: 'Saved in your account' })).toBeDisabled();
  });

  it('clears the spouse amount on Reset', () => {
    const year = new Date().getFullYear();
    render(
      <TaxCalculatorClient
        accounts={SAMPLE_ACCOUNTS}
        transactions={SAMPLE_TRANSACTIONS}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{ [String(year)]: { employmentIncome: '90000', claimSpouse: true, spouseNetIncome: '1200', updatedAt: 1 } }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    expect(screen.getByRole('checkbox', { name: /I claim the spouse/ })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    // Asked first: Cancel keeps everything
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('checkbox', { name: /I claim the spouse/ })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByRole('alertdialog', { name: 'Reset the year?' })).toHaveTextContent(`Clear all of ${year}'s numbers?`);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    // Cleared on this device; the account is cleared too once saved
    expect(saves()).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Save to your account' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    expect(screen.getByRole('checkbox', { name: /I claim the spouse/ })).not.toBeChecked();
  });
});

describe('saved values read back from the database', () => {
  beforeEach(() => window.localStorage.clear());

  it('has nothing to save when the calculator inputs come back in another key order', () => {
    const year = new Date().getFullYear();
    // The database keeps object keys in its own order
    const wfhCalc = { rent: '20000', heat: '', water: '', months: '12', homeArea: '1000', workArea: '100',
      supplies: '', internet: '', electricity: '', maintenance: '', onlyForWork: true, hoursPerWeek: '40' };
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{
          [String(year)]: {
            province: 'ON', employmentIncome: '90000', taxDeducted: '', cppPaid: '', eiPaid: '',
            rppContributions: '0', unionDues: '0', rrspContribution: '0', fhsaContribution: '0',
            childCareExpenses: '0', wfhExpenses: '0', wfhMode: 'calculate', wfhCalc,
            spouseTuitionTransfer: '0', otherDeductions: '0', donations: '0', otherIncome: '0',
            whatIfExtraRrsp: 0, t4Slips: [], claimSpouse: false, spouseNetIncome: '0', filed: null, updatedAt: 1,
          },
        }}
      />
    );
    expect(screen.getByRole('button', { name: 'Saved in your account' })).toBeDisabled();
  });
});
