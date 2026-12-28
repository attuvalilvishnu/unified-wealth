import { describe, expect, it } from 'vitest';
import { parseCraDocumentText } from '@/lib/portfolio/craParser';
import { isVerifiedEntry, replacedByReceipt } from '@/lib/portfolio/contributions';
import { candidateKey, reconcileContributionRows } from '@/lib/portfolio/contributionImport';

const entry = (over) => ({
  id: over.id,
  accountType: 'RRSP',
  taxYear: 2026,
  mode: 'additive',
  source: 'screenshot',
  description: 'RRSP · Mar–Dec 2026',
  amount: 100,
  ...over,
});

describe('RRSP receipts prove what was typed in or read from a screenshot', () => {
  const saved = [
    entry({ id: 'own-rest' }),
    entry({ id: 'own-typed', source: 'manual', description: 'Manulife' }),
    entry({ id: 'spousal', description: 'Spousal RRSP · Mar–Dec 2026' }),
    entry({ id: 'own-first60', taxYear: 2025, description: 'RRSP · First 60 days of 2026' }),
    entry({ id: 'proved', source: 'cra_pdf' }),
  ];
  const receipt = (over) => entry({ id: 'new', source: 'cra_pdf', ...over });

  it('a Mar–Dec receipt replaces the unverified own ones of its year, typed in ones too', () => {
    expect(replacedByReceipt(receipt({}), saved).map((e) => e.id)).toEqual([
      'own-rest',
      'own-typed',
    ]);
  });

  it('a spousal receipt replaces only spousal ones; a first-60-days one only its period', () => {
    const spousal = receipt({ description: 'Spousal RRSP · Mar–Dec 2026' });
    expect(replacedByReceipt(spousal, saved).map((e) => e.id)).toEqual(['spousal']);
    const first60 = receipt({ taxYear: 2025, description: 'RRSP · First 60 days of 2026' });
    expect(replacedByReceipt(first60, saved).map((e) => e.id)).toEqual(['own-first60']);
  });

  it('a screenshot replaces nothing, and is not verified', () => {
    expect(replacedByReceipt(entry({ id: 'x' }), saved)).toEqual([]);
    expect(isVerifiedEntry(entry({ id: 'x' }))).toBe(false);
    expect(isVerifiedEntry(receipt({}))).toBe(true);
  });
});

describe('a group plan page with an RRSP and a pension plan (RPP)', () => {
  const text = [
    'Manulife',
    'Your plans as of Dec 15, 2026',
    'Group RRSP',
    'Your contributions year to date $4,625.00',
    'Employer contributions year to date $2,312.50',
    'Registered Pension Plan (RPP)',
    'Required employee contributions $3,100.00',
    'Employer contributions $3,100.00',
  ].join('\n');

  it('reads the RRSP part as RRSP (the employer’s too) and only your RPP part as RPP', () => {
    const { rows } = parseCraDocumentText(text, { sourceKind: 'screenshot' });
    expect(rows.map((r) => [r.accountType, r.taxYear, r.amount, r.mode || 'additive'])).toEqual([
      ['RRSP', 2026, 4625, 'additive'],
      ['RRSP', 2026, 2312.5, 'additive'],
      ['RPP', 2026, 3100, 'override'],
    ]);
  });

  it('keeps own, spousal and RPP rows apart in the preview, RPP as the total so far', () => {
    const { rows } = parseCraDocumentText(text, { sourceKind: 'screenshot' });
    const spousal = { ...rows[0], description: 'Spousal RRSP · Mar–Dec 2026' };
    const { rows: preview } = reconcileContributionRows({
      candidateRows: [...rows, spousal],
      today: new Date('2026-12-28'),
    });
    expect(preview.map((r) => [r.key, r.amount, r.action]).sort()).toEqual([
      ['RPP::2026', 3100, 'override'],
      ['RRSP::2026::own@manulife', 6937.5, 'additive'],
      ['RRSP::2026::spousal:rest@manulife', 4625, 'additive'],
    ]);
    expect(candidateKey(spousal)).toBe('RRSP::2026::spousal:rest@manulife');
  });
});

describe('the standard RRSP receipt, boxes A and B', () => {
  // The layout of a group plan's receipt (here Manulife), printed three times on the page; the
  // numbers are made up
  const copy = [
    'Tax Receipt for RRSP Contributions / Reçu d’impôt pour les cotisations versées à un REER',
    'POLICY NUMBER',
    'CERTIFICATE NO. OWNER’S S.I.N NAME OF SPOUSE CONTRIBUTOR SPOUSE’S S.I.N. RECEIPT NUMBER',
    '11112222',
    '123 456 789',
    'PAID IN TAXATION YEAR 2025',
    'SOMME VERSÉE AU COURS DE L’ANNÉE',
    'D’IMPOSITION 2025',
    'PAID WITHIN 60 DAYS AFTER END OF 2025',
    'A $1,234.56 B $78.90',
    'This policy is a retirement savings plan registered under the Income Tax Act (Canada)',
    'Contribution',
    '01094 MPS Manulife',
    'DATE PRODUCED: 13 Jan 2026',
  ].join('\n');
  const text = [copy, copy, copy].join('\n');

  it('reads box A as the tax year after its first 60 days, box B as the 60 days after, once', () => {
    const { rows, documentLabel } = parseCraDocumentText(text, { sourceKind: 'cra_pdf' });
    expect(documentLabel).toBe('RRSP tax receipt');
    expect(rows.map((r) => [r.taxYear, r.amount, r.description, r.institution])).toEqual([
      [2025, 1234.56, 'RRSP · Mar–Dec 2025', 'Manulife'],
      [2025, 78.9, 'RRSP · First 60 days of 2026', 'Manulife'],
    ]);
  });

  it('leaves out an empty box, and verifies what it covers', () => {
    const { rows } = parseCraDocumentText(text.replaceAll('B $78.90', 'B $0.00'), {
      sourceKind: 'cra_pdf',
    });
    expect(rows).toHaveLength(1);
    expect(isVerifiedEntry(rows[0])).toBe(true);
    const typed = entry({ id: 't', taxYear: 2025, source: 'manual', description: '' });
    expect(replacedByReceipt({ ...rows[0], mode: 'additive' }, [typed]).map((e) => e.id)).toEqual([
      't',
    ]);
  });
});

describe('a receipt for a year the CRA already assessed', () => {
  it('is saved as a record, and the CRA total still sets the room', () => {
    const { rows } = reconcileContributionRows({
      candidateRows: [
        {
          accountType: 'RRSP',
          taxYear: 2025,
          amount: 951.9,
          institution: 'Manulife',
          description: 'RRSP · Mar–Dec 2025',
          source: 'cra_pdf',
        },
      ],
      existingManualEntries: [
        { accountType: 'RRSP', taxYear: 2025, amount: 9000, mode: 'override', source: 'cra_pdf' },
      ],
      today: new Date('2026-12-28'),
    });
    expect(rows.map((r) => [r.status, r.action, r.recordOnly])).toEqual([
      ['record', 'additive', true],
    ]);
  });
});
