import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { parseTaxDocumentText, readProvinceOfEmployment } from '@/lib/tax/t4Parser';
import { TaxCalculatorClient } from '@/components/tax/TaxCalculatorClient';
import { SAMPLE_FX_RATE } from '@/lib/sample/portfolioSample';

// A made-up slip
const slip = (code) =>
  `T4 Statement of Remuneration Paid 2025\nProvince of employment ${code}\nBox 14 Employment income 50,000.00\nBox 22 Income tax deducted 9,000.00`;

describe('box 10, the province of employment', () => {
  it('reads the code after its label, in English or French or as box 10', () => {
    expect(readProvinceOfEmployment('Province of employment\nAB')).toBe('AB');
    expect(readProvinceOfEmployment("Province d'emploi QC")).toBe('QC');
    expect(readProvinceOfEmployment('Box 10 BC')).toBe('BC');
    // "on" in a sentence is not Ontario
    expect(readProvinceOfEmployment('Province of employment based on your address')).toBeNull();
    expect(parseTaxDocumentText(slip('AB')).provinceOfEmployment).toBe('AB');
  });
});

describe('a T4 from another province', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reminds that the tax goes by the province on December 31', () => {
    window.localStorage.clear();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
    render(<TaxCalculatorClient accounts={[]} transactions={[]} contributionEntries={[]} fxRate={SAMPLE_FX_RATE} />);
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    const panel = within(screen.getByRole('tabpanel', { name: /T4/ }));
    fireEvent.click(panel.getByRole('button', { name: /paste the text/i }));
    fireEvent.change(panel.getByRole('textbox', { name: /Text to paste/ }), { target: { value: slip('AB') } });
    fireEvent.click(panel.getByRole('button', { name: 'Read the boxes' }));
    expect(panel.getByText(/Box 10 AB/)).toBeInTheDocument();
    expect(panel.getByRole('note')).toHaveTextContent(/work in Alberta \(box 10\).*where you lived on December 31/);
  });
});

describe('Quebec in the province pickers', () => {
  const renderWith = (drafts) =>
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={drafts}
      />
    );

  it('is not offered, since its provincial return is Revenu Québec’s', () => {
    window.localStorage.clear();
    renderWith(null);
    fireEvent.click(screen.getAllByRole('button', { name: /Province or territory/ })[0]);
    expect(screen.getByRole('option', { name: /Ontario/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Quebec/ })).toBeNull();
    expect(screen.queryByText(/TP-1/)).toBeNull();
  });

  it('a draft saved with Quebec says what is missing and can still be changed', () => {
    window.localStorage.clear();
    const year = String(new Date().getFullYear());
    renderWith({ [year]: { province: 'QC', employmentIncome: '60000', updatedAt: 1 } });
    expect(screen.getByRole('alert')).toHaveTextContent(/TP-1.*Revenu Québec/);
    fireEvent.click(screen.getAllByRole('button', { name: /Province or territory/ })[0]);
    expect(screen.getByRole('option', { name: /Quebec/ })).toBeInTheDocument();
  });
});

describe('a year with no T4', () => {
  it('makes the return from the rest once "No T4" is ticked', () => {
    window.localStorage.clear();
    render(<TaxCalculatorClient accounts={[]} transactions={[]} contributionEntries={[]} fxRate={SAMPLE_FX_RATE} />);
    expect(screen.getByText(/To get \d{4} ready to file, add employment income/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    const panel = within(screen.getByRole('tabpanel', { name: /T4/ }));
    fireEvent.click(panel.getByRole('checkbox', { name: /No T4 for/ }));
    expect(panel.queryByRole('button', { name: 'Read the boxes' })).toBeNull();
    expect(panel.getByRole('note')).toHaveTextContent(/Canada Child Benefit and the GST\/HST credit/);
    expect(screen.getByText(/Ready to file with CRA/)).toBeInTheDocument();
    expect(screen.getByText('No T4 this year')).toBeInTheDocument();
  });
});

describe('a year marked as filed before the newer fields', () => {
  it('stays matched when only the child-benefit spouse income or a new default differs, and names a real change', () => {
    window.localStorage.clear();
    const year = String(new Date().getFullYear());
    const amounts = { province: 'ON', employmentIncome: '60000', taxDeducted: '9000', cppPaid: '3500', eiPaid: '1000', claimSpouse: false, spouseNetIncome: '0' };
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{
          [year]: { ...amounts, spouseNetIncome: '42000', filed: { at: '2026-04-01T00:00:00Z', amounts }, updatedAt: 1 },
        }}
      />
    );
    expect(screen.queryByText(/no longer match/)).toBeNull();
  });

  it('names what changed', () => {
    window.localStorage.clear();
    const year = String(new Date().getFullYear());
    const amounts = { province: 'ON', employmentIncome: '60000', taxDeducted: '9000', cppPaid: '3500', eiPaid: '1000' };
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{
          [year]: { ...amounts, employmentIncome: '61000', filed: { at: '2026-04-01T00:00:00Z', amounts }, updatedAt: 1 },
        }}
      />
    );
    expect(screen.getAllByText(/no longer match/)[0]).toHaveTextContent(/Changed: employment income\./);
  });
});
