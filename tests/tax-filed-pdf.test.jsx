import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { buildTaxSummaryPdf, summaryTableRows } from '@/lib/tax/summaryPdf';

vi.mock('@/lib/tax/summaryPdf', async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, buildTaxSummaryPdf: vi.fn(original.buildTaxSummaryPdf) };
});
import { TaxCalculatorClient } from '@/components/tax/TaxCalculatorClient';
import { SAMPLE_FX_RATE } from '@/lib/sample/portfolioSample';

// Made-up numbers throughout
const result = calculateCanadianTax({
  taxYear: 2025,
  province: 'ON',
  employmentIncome: 88000,
  taxDeducted: 19000,
  cppPaid: 4034.1,
  eiPaid: 1077.48,
  rrspContribution: 4000,
});

describe('summary PDF', () => {
  it('lists the notice lines with the refund or balance last', () => {
    const rows = summaryTableRows(result, 'ON');
    expect(rows[0][0]).toBe('15000');
    expect(rows[0][2]).toBe('88,000');
    const last = rows.at(-1);
    expect(last[1]).toBe(result.refundOrOwing >= 0 ? 'Refund (CR)' : 'Balance owing (DR)');
    expect(rows.some(([, label]) => label.includes('health premium'))).toBe(true);
  });

  it('makes a one-page PDF for the year, marked as an estimate', async () => {
    const doc = await buildTaxSummaryPdf({
      result,
      province: 'ON',
      taxYear: 2025,
      inputs: [['Employment income (box 14)', 88000], ['Donations', 0]],
    });
    expect(doc.getNumberOfPages()).toBe(1);
    const text = doc.output();
    expect(text).toContain('Tax summary 2025');
    expect(text).toContain('not a CRA document');
    expect(text).toContain('Employment income \\(box 14\\)');
    // An amount of zero is left out of the amounts used
    expect(text).not.toContain('Donations');
  });
});

describe('filed years', () => {
  const year = new Date().getFullYear();
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
  });
  afterEach(() => vi.unstubAllGlobals());

  const renderYear = (draft) =>
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{ [String(year)]: { employmentIncome: '88000', taxDeducted: '19000', donations: '100', updatedAt: 1, ...draft } }}
      />
    );

  it('points out a change after marking filed, and puts the filed numbers back', () => {
    renderYear({});
    fireEvent.click(screen.getByRole('checkbox', { name: /Filed with CRA/ }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Filed')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    // Filed years are locked until unlocked
    expect(screen.getByLabelText(/^Donations/)).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Province or territory' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Unlock to edit' }));
    expect(screen.getByLabelText(/^Donations/)).toBeEnabled();
    fireEvent.change(screen.getByLabelText(/^Donations/), { target: { value: '900' } });
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent(`${year} is marked as filed`);
    expect(screen.getByText('Filed · changed since')).toBeTruthy();

    fireEvent.click(screen.getAllByRole('button', { name: 'Put back the filed numbers' })[0]);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByDisplayValue('100')).toBeTruthy();
  });

  it('stops pointing out changes once unmarked, and keeps the mark with the year', () => {
    renderYear({ filed: { at: '2026-04-01T00:00:00Z', amounts: { employmentIncome: '88000', donations: '50' } } });
    expect(screen.getByRole('checkbox', { name: /Filed with CRA/ })).toBeChecked();
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent('marked as filed');
    act(() => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Unmark as filed' })[0]);
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('checkbox', { name: /Filed with CRA/ })).not.toBeChecked();
  });

  const openExport = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    return screen.getByRole('button', { name: `Preview the ${year} summary PDF` });
  };

  it('offers the PDF only once the T4 amounts are in', () => {
    renderYear({ cppPaid: '', eiPaid: '' });
    expect(screen.getByText(`To get ${year} ready to file, add CPP paid, EI paid. The summary PDF and T1 worksheet in Export turn on then.`)).toBeTruthy();
    const pdf = openExport();
    expect(pdf).toHaveAttribute('aria-disabled', 'true');
    // Tapping it says what is missing, and makes no PDF
    fireEvent.click(pdf);
    expect(screen.getByText(`Add CPP paid, EI paid for ${year} to make the summary PDF and the T1 worksheet.`)).toBeTruthy();
    expect(buildTaxSummaryPdf).not.toHaveBeenCalled();
    // The T1 worksheet waits for the same amounts
    const excel = screen.getByRole('button', { name: 'Preview T1 worksheet as Excel' });
    expect(excel).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(excel);
    expect(screen.queryByRole('form', { name: `Your details for ${year}` })).toBeNull();
  });

  it('says the year is ready to file once the T4 amounts are in', () => {
    renderYear({ cppPaid: '4000', eiPaid: '1000' });
    expect(screen.getByText('Ready to file with CRA.')).toBeTruthy();
    expect(openExport()).toHaveAttribute('aria-disabled', 'false');
  });

  it('previews the shown year’s summary, then downloads it', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:summary');
    URL.revokeObjectURL = vi.fn();
    renderYear({ cppPaid: '4000', eiPaid: '1000' });
    fireEvent.click(openExport());
    expect(await screen.findByRole('document', { name: `Summary ${year} PDF preview` })).toBeInTheDocument();
    expect(buildTaxSummaryPdf).toHaveBeenCalledTimes(1);
    const [options] = buildTaxSummaryPdf.mock.calls[0];
    expect(options.taxYear).toBe(year);
    expect(options.inputs).toContainEqual(['Employment income (box 14)', '88000']);
    // No Step 1 details for the summary
    expect(screen.queryByRole('form', { name: `Your details for ${year}` })).toBeNull();
    const doc = await buildTaxSummaryPdf.mock.results[0].value;
    const save = vi.spyOn(doc, 'save').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Download Summary PDF' }));
    expect(save).toHaveBeenCalledWith(`tax-summary-${year}.pdf`);
  });
});

describe('province by year', () => {
  beforeEach(() => window.localStorage.clear());

  it('keeps a province for each year, picked in the panel', () => {
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{
          2025: { province: 'BC', employmentIncome: '60000', updatedAt: 1 },
          2026: { province: 'ON', employmentIncome: '65000', updatedAt: 1 },
        }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    const pickYear = (y) => {
      fireEvent.click(screen.getByRole('button', { name: 'Tax year for these amounts' }));
      fireEvent.click(screen.getByRole('option', { name: y }));
    };
    pickYear('2025');
    expect(screen.getByRole('button', { name: 'Province or territory for 2025' }).textContent).toMatch(/BC/);
    pickYear('2026');
    expect(screen.getByRole('button', { name: 'Province or territory for 2026' }).textContent).toMatch(/ON/);

    // Changing 2026's province leaves 2025's as it was
    fireEvent.click(screen.getByRole('button', { name: 'Province or territory for 2026' }));
    fireEvent.click(screen.getByRole('option', { name: /\(AB\)/ }));
    pickYear('2025');
    expect(screen.getByRole('button', { name: 'Province or territory for 2025' }).textContent).toMatch(/BC/);
    pickYear('2026');
    expect(screen.getByRole('button', { name: 'Province or territory for 2026' }).textContent).toMatch(/AB/);
  });
});

describe('the lock on a filed year', () => {
  beforeEach(() => window.localStorage.clear());

  it('locks again on switching year, and stays open for a year not filed', () => {
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{
          2025: { employmentIncome: '60000', filed: { at: '2026-04-01T00:00:00Z', amounts: { employmentIncome: '60000' } }, updatedAt: 1 },
          2026: { employmentIncome: '65000', updatedAt: 1 },
        }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    const pickYear = (y) => {
      fireEvent.click(screen.getByRole('button', { name: 'Tax year for these amounts' }));
      fireEvent.click(screen.getByRole('option', { name: y }));
    };
    expect(screen.getByLabelText(/^Donations/)).toBeEnabled();
    pickYear('2025');
    expect(screen.getByLabelText(/^Donations/)).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Unlock to edit' }));
    expect(screen.getByLabelText(/^Donations/)).toBeEnabled();
    pickYear('2026');
    pickYear('2025');
    expect(screen.getByLabelText(/^Donations/)).toBeDisabled();
  });
});
