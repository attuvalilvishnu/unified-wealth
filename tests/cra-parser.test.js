import { describe, expect, it } from 'vitest';
import {
  detectCraDocumentType,
  parseCraDocumentText,
  redactSensitiveText,
} from '@/lib/portfolio/craParser';

describe('CRA document parser', () => {
  it('redacts 9-digit SIN patterns in extracted text', () => {
    const clean = redactSensitiveText('Social Insurance Number: 123-456-789 and 987 654 321');
    expect(clean).not.toContain('123-456-789');
    expect(clean).not.toContain('987 654 321');
    expect(clean).toContain('***-***-***');
  });

  it('parses CRA TFSA Transaction Summary and ignores room/limit lines', () => {
    const sample = `
      Canada Revenue Agency - TFSA Transaction Summary
      SIN: 123-456-789
      Available TFSA contribution room for 2025: $14,500.00
      Year   Contributions   Withdrawals
      2024   $7,000.00       $0.00
      2023   $6,500.00       $1,000.00
      Total unused TFSA contribution room: $7,500.00
    `;

    expect(detectCraDocumentType(sample)).toBe('CRA_TFSA_SUMMARY');
    const parsed = parseCraDocumentText(sample, { sourceKind: 'cra_pdf' });

    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({
      accountType: 'TFSA',
      taxYear: 2024,
      amount: 7000,
      withdrawals: 0,
      source: 'cra_pdf',
    });
    expect(parsed.rows[1]).toMatchObject({
      accountType: 'TFSA',
      taxYear: 2023,
      amount: 6500,
      withdrawals: 1000,
    });
    expect(parsed.previewLines.join(' ')).not.toContain('123-456-789');
  });

  it('parses CRA Notice of Assessment using limit-year - 1 when Tax Year is implicit', () => {
    const noaText = `
      Canada Revenue Agency
      Notice of assessment
      2025 RRSP deduction limit statement
      Allowable RRSP contributions deducted on your return: $11,500.00
      Your 2025 RRSP deduction limit: $32,490.00
      Unused RRSP contributions available to deduct in 2025: $2,000.00
      Total FHSA contributions deducted: $8,000.00
      Net income: $125,000.00
      Refund: $1,840.00
    `;

    expect(detectCraDocumentType(noaText)).toBe('CRA_NOA');
    const parsed = parseCraDocumentText(noaText, { sourceKind: 'cra_pdf' });

    const rrspRow = parsed.rows.find((r) => r.accountType === 'RRSP');
    const fhsaRow = parsed.rows.find((r) => r.accountType === 'FHSA');
    expect(rrspRow).toMatchObject({
      accountType: 'RRSP',
      taxYear: 2024,
      amount: 11500,
    });
    expect(fhsaRow).toMatchObject({
      accountType: 'FHSA',
      taxYear: 2024,
      amount: 8000,
    });
    expect(parsed.warnings.length).toBeGreaterThan(0);
  });

  it('parses RRSP contribution receipts including CRA first-60-days rule and Spousal RRSP', () => {
    const rrspText = `
      Wealthsimple Investments Inc.
      RRSP Contribution Receipt - Spousal RRSP
      Period: March 2, 2024 to December 31, 2024   Amount contributed: $4,500.00
      Period: First 60 days of 2025              Amount contributed: $3,500.00
    `;

    const parsed = parseCraDocumentText(rrspText, { sourceKind: 'cra_pdf' });
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({
      accountType: 'RRSP',
      taxYear: 2024,
      amount: 4500,
      institution: 'Wealthsimple',
    });
    expect(parsed.rows[0].description).toContain('Spousal RRSP');
    expect(parsed.rows[1]).toMatchObject({
      accountType: 'RRSP',
      taxYear: 2024,
      amount: 3500,
    });
  });

  it('parses CRA T4FHSA / FHSA contribution statements', () => {
    const fhsaText = `
      T4FHSA Statement of First Home Savings Account
      Tax year 2024 - Wealthsimple
      Box 18 Contributions to a FHSA: $8,000.00
      Lifetime FHSA limit: $40,000.00
    `;

    expect(detectCraDocumentType(fhsaText)).toBe('CRA_FHSA_SUMMARY');
    const parsed = parseCraDocumentText(fhsaText, { sourceKind: 'cra_text' });

    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({
      accountType: 'FHSA',
      taxYear: 2024,
      amount: 8000,
      institution: 'Wealthsimple',
    });
  });

  it('parses verbatim CRA Notice of Assessment lines with 20800/20805 codes and parenthesized amounts', () => {
    const verbatimNoa = `
      Canada Revenue Agency
      We assessed your 2024 income tax and benefit return
      20800   RRSP deduction   9,250
      20805   FHSA deduction   8,000
      RRSP/PRPP deduction limit statement
      RRSP deduction limit for 2024   28,000
      Minus: Allowable RRSP contributions deducted for 2024   (9,250)
      RRSP deduction limit for 2025   34,500
      Unused RRSP contributions previously reported and available to deduct for 2025   1,500
    `;

    expect(detectCraDocumentType(verbatimNoa)).toBe('CRA_NOA');
    const parsed = parseCraDocumentText(verbatimNoa, { sourceKind: 'cra_pdf' });

    const rrspRow = parsed.rows.find((r) => r.accountType === 'RRSP');
    const fhsaRow = parsed.rows.find((r) => r.accountType === 'FHSA');

    expect(rrspRow).toMatchObject({
      accountType: 'RRSP',
      taxYear: 2024,
      amount: 9250,
    });
    expect(fhsaRow).toMatchObject({
      accountType: 'FHSA',
      taxYear: 2024,
      amount: 8000,
    });
    expect(parsed.warnings.some((w) => w.includes('$1,500'))).toBe(true);
    expect(parsed.warnings.some((w) => w.includes('TFSA Transaction Summary'))).toBe(true);
    expect(parsed.roomLimits).toContainEqual({
      accountType: 'RRSP',
      year: 2025,
      amount: 34500,
    });

    const multiLineNoa = `
      Notice of assessment
      Tax year: 2025
      Your 2026 RRSP deduction limit
      Description $ Amount
      Unused RRSP deduction room at the end of 2025 12,953
      Plus: Additional RRSP deduction limit earned in 2025 21,839
      Minus: 2026 net past service pension adjustment (PSPA) 0
      Plus: 2026 pension adjustment reversal (PAR) 0
      Equals: RRSP deduction limit for 2026 34,792
      Minus: Unused RRSP contributions previously reported and available to deduct for 2026 0
      Your available RRSP contribution room for 2026 34,792
    `;
    const parsedMulti = parseCraDocumentText(multiLineNoa, { sourceKind: 'cra_pdf' });
    expect(parsedMulti.roomLimits).toContainEqual({
      accountType: 'RRSP',
      year: 2026,
      amount: 34792,
    });
  });
});

describe('group RRSP receipts and contribution history', () => {
  it('takes a receipt’s total, not its employee and employer parts as well', () => {
    const text = [
      'Manulife',
      'Group Retirement Savings Plan',
      'RRSP Contribution Receipt',
      'Contributions made in the first 60 days of 2026',
      'Employee contributions $1,850.00',
      'Employer contributions $925.00',
      'Total contributions $2,775.00',
    ].join('\n');
    const { rows } = parseCraDocumentText(text, { sourceKind: 'cra_text' });
    expect(rows.map((r) => [r.taxYear, r.amount, r.description])).toEqual([
      [2025, 2775, 'RRSP · First 60 days of 2026'],
    ]);
  });

  it('reads each dated contribution of a history, the first 60 days for the year before', () => {
    const text = [
      'Manulife Group Retirement',
      'Contribution history',
      'Date Source Amount',
      'Feb 15, 2026 Employee $462.50',
      'Mar 15, 2026 Employee $462.50',
      'Mar 15, 2026 Employer $231.25',
      'Total year to date $1,156.25',
    ].join('\n');
    const { rows } = parseCraDocumentText(text, { sourceKind: 'cra_text' });
    expect(rows.map((r) => [r.taxYear, r.amount])).toEqual([
      [2025, 462.5],
      [2026, 462.5],
      [2026, 231.25],
    ]);
  });
});

describe('spousal RRSP contributions', () => {
  it('count toward your own room with your RRSP ones, each one named', () => {
    const text = [
      'Manulife Group Retirement',
      'Contribution history',
      'Date Plan Amount',
      'Mar 15, 2026 Group RRSP $462.50',
      'Mar 15, 2026 Spousal RRSP $300.00',
      'Apr 15, 2026 Group RRSP $462.50',
    ].join('\n');
    const { rows } = parseCraDocumentText(text, { sourceKind: 'cra_text' });
    expect(rows.map((r) => [r.accountType, r.taxYear, r.amount, r.description])).toEqual([
      ['RRSP', 2026, 462.5, 'RRSP · Mar–Dec 2026'],
      ['RRSP', 2026, 300, 'Spousal RRSP · Mar–Dec 2026'],
      ['RRSP', 2026, 462.5, 'RRSP · Mar–Dec 2026'],
    ]);
  });
});
