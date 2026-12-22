import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { calculateWorkFromHome, readWorkFromHome } from '@/lib/tax/workFromHome';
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
    expect(screen.getByDisplayValue('1,600')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Calculate' }));
    fireEvent.change(screen.getByLabelText('Home size'), { target: { value: '1000' } });
    fireEvent.change(screen.getByLabelText('Work space size'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Rent/), { target: { value: '24000' } });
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
    expect(screen.getByDisplayValue('1200')).toBeTruthy();
    expect(screen.getAllByText('$150.00').length).toBeGreaterThan(0);
  });
});
