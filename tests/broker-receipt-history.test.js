import { describe, expect, it } from 'vitest';
import { listCraImports } from '../src/lib/portfolio/contributions';
import { reconcileContributionRows } from '../src/lib/portfolio/contributionImport';

const receipt = (over) => ({
  accountType: 'RRSP',
  taxYear: 2025,
  amount: 500,
  mode: 'additive',
  source: 'cra_pdf',
  institution: 'Example Life',
  description: 'RRSP · Mar–Dec 2025',
  ...over,
});

describe('import history of broker tax receipts', () => {
  it('names the broker and tells own and spousal receipts apart', () => {
    const list = listCraImports([
      receipt({ createdAt: '2026-12-28T10:00:00Z' }),
      receipt({
        createdAt: '2026-12-28T11:00:00Z',
        amount: 250.5,
        description: 'Spousal RRSP · First 60 days of 2026',
      }),
    ]);
    expect(list.map((item) => item.name)).toEqual([
      'Example Life spousal RRSP tax receipt',
      'Example Life RRSP tax receipt',
    ]);
    expect(list[0].covers).toBe('Spousal RRSP 2025 · First 60 days · $250.50');
    expect(list[1].covers).toBe('RRSP 2025 · Mar–Dec · $500.00');
    expect(list[1].broker).toBe(true);
  });

  it('keeps a CRA document named as one', () => {
    const [item] = listCraImports([
      receipt({
        createdAt: '2026-12-28T10:00:00Z',
        mode: 'override',
        institution: 'CRA',
        description: 'CRA NOA 2025 RRSP limit',
      }),
    ]);
    expect(item.name).toBe('CRA Notice of Assessment');
    expect(item.broker).toBeUndefined();
  });
});

describe('uploading receipts again', () => {
  const saved = [
    receipt({ id: 'a', amount: 1338.75, description: 'RRSP · First 60 days of 2026' }),
  ];
  const upload = (over) => ({
    accountType: 'RRSP',
    taxYear: 2025,
    amount: 1338.75,
    currency: 'CAD',
    source: 'cra_pdf',
    institution: 'Example Life',
    description: 'RRSP · First 60 days of 2026',
    ...over,
  });

  it('skips a receipt saved before', () => {
    const { rows } = reconcileContributionRows({
      candidateRows: [upload()],
      existingManualEntries: saved,
    });
    expect(rows[0]).toMatchObject({ duplicate: true, action: 'skip' });
  });

  it('changes one saved as the other kind, without adding it twice', () => {
    const { rows } = reconcileContributionRows({
      candidateRows: [upload({ description: 'Spousal RRSP · First 60 days of 2026' })],
      existingManualEntries: saved,
    });
    expect(rows[0]).toMatchObject({ duplicate: false, replacesKind: 'own', action: 'additive' });
  });

  it('keeps receipts of several files apart, even of one period', () => {
    const { rows } = reconcileContributionRows({
      candidateRows: [
        upload({ amount: 222.11, fileIndex: 0 }),
        upload({ amount: 95.19, fileIndex: 1 }),
      ],
    });
    expect(rows.map((row) => row.amount)).toEqual([222.11, 95.19]);
  });
});

describe('a receipt saved as both kinds', () => {
  it('is saved once more as the kind picked now, so one copy is left', () => {
    const both = [
      receipt({ id: 'a', amount: 1338.75, description: 'RRSP · First 60 days of 2026' }),
      receipt({ id: 'b', amount: 1338.75, description: 'Spousal RRSP · First 60 days of 2026' }),
    ];
    const { rows } = reconcileContributionRows({
      candidateRows: [
        {
          accountType: 'RRSP',
          taxYear: 2025,
          amount: 1338.75,
          source: 'cra_pdf',
          institution: 'Example Life',
          description: 'Spousal RRSP · First 60 days of 2026',
        },
      ],
      existingManualEntries: both,
    });
    expect(rows[0]).toMatchObject({ duplicate: false, replacesKind: 'own', action: 'additive' });
  });
});
