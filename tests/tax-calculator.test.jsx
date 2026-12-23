import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { parseT4SlipText, parseTaxDocumentText } from '@/lib/tax/t4Parser';
import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { TaxCalculatorClient, mergeDraftStores } from '@/components/tax/TaxCalculatorClient';
import { SAMPLE_ACCOUNTS, SAMPLE_FX_RATE, SAMPLE_TRANSACTIONS } from '@/lib/sample/portfolioSample';

describe('T4 Slip Parser & Canadian Tax Calculator', () => {
  beforeEach(() => window.localStorage.clear());
  it('parses standard T4 box values from extracted text', () => {
    const sampleT4 = `
      Statement of Remuneration Paid (T4)
      Year: 2025
      Box 14 Employment income: $105,000.00
      Box 16 Employee's CPP contributions: $4,034.10
      Box 16A Employee's second CPP contributions (CPP2): $188.00
      Box 18 Employee's EI premiums: $1,077.48
      Box 20 RPP contributions: $2,500.00
      Box 22 Income tax deducted: $25,400.00
      Box 44 Union dues: $650.00
    `;
    const result = parseT4SlipText(sampleT4);
    expect(result.taxYear).toBe(2025);
    expect(result.boxes.box14).toBe(105000);
    expect(result.boxes.box16).toBe(4034.1);
    expect(result.boxes.box16a).toBe(188);
    expect(result.boxes.box18).toBe(1077.48);
    expect(result.boxes.box20).toBe(2500);
    expect(result.boxes.box22).toBe(25400);
    expect(result.boxes.box44).toBe(650);
    expect(result.detectedCount).toBe(7);
  });

  it('computes federal + provincial tax, RRSP/FHSA savings, child care, and spouse tuition transfer', () => {
    const base = calculateCanadianTax({
      province: 'ON',
      employmentIncome: 100000,
      taxDeducted: 24000,
      cppPaid: 4034,
      eiPaid: 1077,
      rrspContribution: 10000,
      fhsaContribution: 8000,
    });
    // The enhanced part of CPP (1 of 5.95 points) is a deduction too
    expect(base.taxableIncome).toBeCloseTo(82000 - 4034 / 5.95, 2);
    expect(base.rrspFhsaTaxSavings).toBeGreaterThan(4500);
    expect(base.refundOrOwing).toBeGreaterThan(0);
    expect(base.marginalRatePct).toBeGreaterThan(25);

    const withFamily = calculateCanadianTax({
      province: 'ON',
      employmentIncome: 100000,
      taxDeducted: 24000,
      cppPaid: 4034,
      eiPaid: 1077,
      rrspContribution: 10000,
      fhsaContribution: 8000,
      childCareExpenses: 8000,
      spouseTuitionTransfer: 5000,
    });
    expect(withFamily.taxableIncome).toBeCloseTo(74000 - 4034 / 5.95, 2);
    expect(withFamily.totalTax).toBeLessThan(base.totalTax);
    expect(withFamily.refundOrOwing).toBeGreaterThan(base.refundOrOwing);
  });

  it('parses T2202, RRSP, Child Care, and Donation receipts via parseTaxDocumentText', () => {
    const t2202 = parseTaxDocumentText('T2202 Tuition and Enrolment Certificate 2025\nTotal eligible tuition fees: $6,400.00');
    expect(t2202.docType).toBe('T2202');
    expect(t2202.receipts.tuition).toBe(6400);

    const rrsp = parseTaxDocumentText('Manulife RRSP Contribution Receipt\nTotal RRSP contributions: $4,250.00');
    expect(rrsp.docType).toBe('RRSP Receipt');
    expect(rrsp.receipts.rrsp).toBe(4250);

    const childCare = parseTaxDocumentText('YMCA Child Care Tax Receipt 2025\nTotal amount paid: $5,800.00');
    expect(childCare.docType).toBe('Child Care Receipt');
    expect(childCare.receipts.childCare).toBe(5800);

    const wfh = parseTaxDocumentText('Form T2200 / T777 Work From Home\nTotal employment expenses: $1,850.00');
    expect(wfh.docType).toBe('T2200 / WFH');
    expect(wfh.receipts.wfh).toBe(1850);

    const donation = parseTaxDocumentText('Official Donation Receipt\nEligible amount of gift: $500.00');
    expect(donation.docType).toBe('Donation Receipt');
    expect(donation.receipts.donations).toBe(500);
  });

  it('renders TaxCalculatorClient with T4 upload and pre-filled RRSP/FHSA', () => {
    const currentYear = new Date().getFullYear();
    render(
      <TaxCalculatorClient
        accounts={SAMPLE_ACCOUNTS}
        transactions={SAMPLE_TRANSACTIONS}
        contributionEntries={[
          {
            id: 'c1',
            accountType: 'RRSP',
            taxYear: currentYear,
            amount: 3500,
            mode: 'additive',
          },
          {
            id: 'c2',
            accountType: 'FHSA',
            taxYear: currentYear,
            amount: 2000,
            mode: 'additive',
          },
        ]}
        fxRate={SAMPLE_FX_RATE}
      />
    );
    expect(screen.getByText(/^Tax refund$/i)).toBeTruthy();
    expect(screen.getByText('RRSP $3,500')).toBeTruthy();
    const slider = screen.getByRole('slider', { name: /Extra RRSP or FHSA/ });
    const room = Number(slider.getAttribute('max'));
    expect(room).toBeGreaterThan(6000);
    fireEvent.change(slider, { target: { value: '1000' } });
    expect(screen.getByText('FHSA $3,000')).toBeTruthy();
    expect(screen.getByText('RRSP $3,500')).toBeTruthy();
    fireEvent.change(slider, { target: { value: String(room - 30) } });
    expect(screen.getByText(/\$0 room left/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(slider, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    expect(screen.getByRole('dialog', { name: 'Your numbers' })).toBeTruthy();
    expect(screen.getByText(/Upload T4 & Tax Receipts \(PDF, photo or TXT\)/i)).toBeTruthy();
    expect(screen.getByText(/RRSP, FHSA & Other Deductions/i)).toBeTruthy();
    expect(screen.getByDisplayValue('3,500')).toBeTruthy();
    expect(screen.getByDisplayValue('2,000')).toBeTruthy();
  });

  it('restores saved tax calculation values from initialSavedDrafts', () => {
    const currentYear = new Date().getFullYear();
    render(
      <TaxCalculatorClient
        accounts={SAMPLE_ACCOUNTS}
        transactions={SAMPLE_TRANSACTIONS}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{
          [String(currentYear)]: {
            province: 'BC',
            employmentIncome: '112000',
            childCareExpenses: '4200',
            wfhExpenses: '1600',
            spouseTuitionTransfer: '3000',
            updatedAt: 1700000000000,
          },
        }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    expect(screen.getByDisplayValue('112,000')).toBeTruthy();
    expect(screen.getByDisplayValue('4,200')).toBeTruthy();
    expect(screen.getByDisplayValue('1,600')).toBeTruthy();
    expect(screen.getByDisplayValue('3,000')).toBeTruthy();
  });

  it('shows over-contribution alert when RRSP or FHSA exceeds the limit', () => {
    const currentYear = new Date().getFullYear();
    render(
      <TaxCalculatorClient
        accounts={SAMPLE_ACCOUNTS}
        transactions={SAMPLE_TRANSACTIONS}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{
          [String(currentYear)]: {
            rrspContribution: '45000',
            fhsaContribution: '12000',
            updatedAt: 1700000000000,
          },
        }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(/RRSP over the limit/i);
    expect(alert.textContent).toMatch(/FHSA over the limit/i);
  });

  it('starts empty, with no sample numbers', () => {
    render(<TaxCalculatorClient accounts={[]} transactions={[]} contributionEntries={[]} />);
    expect(screen.getByText(/Add your T4 to see your refund/)).toBeTruthy();
    expect(screen.queryByText(/Sample numbers/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    expect(screen.queryByDisplayValue('95,000')).toBeNull();
  });

  it('shows whole dollars, no minus on zero, and commas in the boxes', () => {
    const currentYear = new Date().getFullYear();
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        initialSavedDrafts={{
          [String(currentYear)]: { employmentIncome: '95000', rrspContribution: '0', fhsaContribution: '0', updatedAt: 1 },
        }}
      />
    );
    const row = screen.getByText('Deductions from total income').closest('tr');
    expect(row.querySelectorAll('td')[2].textContent).toBe('0');
    expect(screen.getAllByText('$95,000').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    const income = screen.getByDisplayValue('95,000');
    fireEvent.focus(income);
    expect(income.value).toBe('95000');
    fireEvent.change(income, { target: { value: '100,500.555' } });
    fireEvent.blur(income);
    expect(income.value).toBe('100,500.55');
  });

  it('picks the year inside the panel and shows when synced amounts are in use', () => {
    const entries = [
      { id: 'r25', accountType: 'RRSP', taxYear: 2025, amount: 1200, mode: 'additive' },
      { id: 'r26', accountType: 'RRSP', taxYear: 2026, amount: 3400, mode: 'additive' },
    ];
    render(<TaxCalculatorClient accounts={[]} transactions={[]} contributionEntries={entries} />);
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    const pickYear = (y) => {
      fireEvent.click(screen.getByRole('button', { name: 'Tax year for these amounts' }));
      fireEvent.click(screen.getByRole('option', { name: y }));
    };

    pickYear('2025');
    expect(screen.getAllByText('RRSP $1,200').length).toBeGreaterThan(0);
    expect(screen.getByDisplayValue('1,200')).toBeTruthy();
    expect(screen.getByText('Using synced amounts')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use synced amounts' })).toBeNull();

    pickYear('2026');
    expect(screen.getAllByText('RRSP $3,400').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Tax year' }).textContent).toMatch(/2026/);
  });

  it('starts a year with nothing saved empty, not with the T4 of the year shown before', () => {
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[{ id: 'r24', accountType: 'RRSP', taxYear: 2024, amount: 700, mode: 'additive' }]}
        initialSavedDrafts={{ [new Date().getFullYear()]: { employmentIncome: '91000', wfhExpenses: '1200', updatedAt: 1 } }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    expect(screen.getByDisplayValue('91,000')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tax year for these amounts' }));
    fireEvent.click(screen.getByRole('option', { name: '2024' }));
    expect(screen.queryByDisplayValue('91,000')).toBeNull();
    expect(screen.queryByDisplayValue('1,200')).toBeNull();
    expect(screen.getByDisplayValue('700')).toBeTruthy(); // 2024 RRSP from the accounts
    // Back to this year: its saved T4 again
    fireEvent.click(screen.getByRole('button', { name: 'Tax year for these amounts' }));
    fireEvent.click(screen.getByRole('option', { name: String(new Date().getFullYear()) }));
    expect(screen.getByDisplayValue('91,000')).toBeTruthy();
  });

  it('leaves out a year that only holds a copy of another year', () => {
    const real = { employmentIncome: '91000', taxDeducted: '20000', cppPaid: '4034', updatedAt: 1 };
    const merged = mergeDraftStores(
      { 2026: real },
      { 2024: { ...real, updatedAt: 5 }, 2023: { employmentIncome: '50000', updatedAt: 5 } }
    );
    expect(Object.keys(merged).sort()).toEqual(['2023', '2026']);
    // Saved to the account, or with slips of its own: kept
    expect(Object.keys(mergeDraftStores({ 2026: real, 2024: real }, {})).sort()).toEqual(['2024', '2026']);
    const withSlips = { ...real, t4Slips: [{ id: 's', boxes: {} }], updatedAt: 5 };
    expect(Object.keys(mergeDraftStores({ 2026: real }, { 2024: withSlips })).sort()).toEqual(['2024', '2026']);
  });
});
