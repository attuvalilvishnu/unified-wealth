import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { parseT4SlipText } from '@/lib/tax/t4Parser';
import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { TaxCalculatorClient } from '@/components/tax/TaxCalculatorClient';
import { SAMPLE_ACCOUNTS, SAMPLE_FX_RATE, SAMPLE_TRANSACTIONS } from '@/lib/sample/portfolioSample';

describe('T4 Slip Parser & Canadian Tax Calculator', () => {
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

  it('computes federal + provincial tax and RRSP/FHSA savings', () => {
    const res = calculateCanadianTax({
      province: 'ON',
      employmentIncome: 100000,
      taxDeducted: 24000,
      cppPaid: 4034,
      eiPaid: 1077,
      rrspContribution: 10000,
      fhsaContribution: 8000,
    });
    expect(res.taxableIncome).toBe(82000);
    expect(res.rrspFhsaTaxSavings).toBeGreaterThan(4500);
    expect(res.refundOrOwing).toBeGreaterThan(0);
    expect(res.marginalRatePct).toBeGreaterThan(25);
  });

  it('renders TaxCalculatorClient with T4 upload and pre-filled RRSP/FHSA', () => {
    render(
      <TaxCalculatorClient
        accounts={SAMPLE_ACCOUNTS}
        transactions={SAMPLE_TRANSACTIONS}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
      />
    );
    expect(screen.getByText(/Canadian Tax & Refund Calculator/i)).toBeTruthy();
    expect(screen.getByText(/Upload T4 Slip \(PDF or TXT\)/i)).toBeTruthy();
    expect(screen.getByText(/RRSP, FHSA & Other Deductions/i)).toBeTruthy();
  });
});
