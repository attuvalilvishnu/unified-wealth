import { describe, expect, it } from 'vitest';
import {
  buildRegisteredContributions,
  classifyCashflowTransaction,
  getContributionYear,
  getRrspDeadlineForTaxYear,
  normalizeRegisteredType,
} from '@/lib/portfolio/contributions';

describe('Registered account contributions', () => {
  it('normalizes TFSA, FHSA, RRSP, RESP and ignores non-registered account types', () => {
    expect(normalizeRegisteredType('tfsa')).toBe('TFSA');
    expect(normalizeRegisteredType('FHSA')).toBe('FHSA');
    expect(normalizeRegisteredType('rrsp')).toBe('RRSP');
    expect(normalizeRegisteredType('Resp')).toBe('RESP');
    expect(normalizeRegisteredType('PERSONAL')).toBeNull();
    expect(normalizeRegisteredType('MSB')).toBeNull();
  });

  it('classifies contributions, withdrawals, and RESP grants separately from trades/FX/reinvestments', () => {
    expect(classifyCashflowTransaction({ transactionType: 'CONTRIBUTION', totalAmount: 500 })).toBe(
      'contribution'
    );
    expect(
      classifyCashflowTransaction({ transactionType: 'INTERNAL_CASH_TRANSFER_IN', totalAmount: 2500 })
    ).toBe('contribution');
    expect(classifyCashflowTransaction({ transactionType: 'DEPOSIT', totalAmount: 100 })).toBe(
      'contribution'
    );
    expect(
      classifyCashflowTransaction({ transactionType: 'INTERNAL_CASH_TRANSFER_OUT', totalAmount: -200 })
    ).toBe('withdrawal');
    expect(classifyCashflowTransaction({ transactionType: 'RESP_GRANT', totalAmount: 500 })).toBe(
      'grant'
    );
    expect(classifyCashflowTransaction({ transactionType: 'BUY', totalAmount: -1000 })).toBeNull();
    expect(classifyCashflowTransaction({ transactionType: 'FXT', totalAmount: -50 })).toBeNull();
    expect(classifyCashflowTransaction({ transactionType: 'REI', totalAmount: -25 })).toBeNull();
    expect(classifyCashflowTransaction({ transactionType: 'BRW', totalAmount: 0 })).toBeNull();
    expect(classifyCashflowTransaction({ transactionType: 'DIVIDEND', totalAmount: 42 })).toBeNull();
  });

  it('aggregates annual and cumulative contributions per type and per brokerage account with FX conversion', () => {
    const accounts = [
      { id: 'ws-tfsa', brokerageName: 'Wealthsimple', accountName: 'WS TFSA', accountType: 'TFSA' },
      { id: 'qt-tfsa', brokerageName: 'Questrade', accountName: 'QT TFSA', accountType: 'TFSA' },
      { id: 'ws-fhsa', brokerageName: 'Wealthsimple', accountName: 'WS FHSA', accountType: 'FHSA' },
      { id: 'ws-resp', brokerageName: 'Wealthsimple', accountName: 'WS RESP', accountType: 'RESP' },
      { id: 'ws-cash', brokerageName: 'Wealthsimple', accountName: 'Cash', accountType: 'MSB' },
    ];

    const transactions = [
      {
        id: 't1',
        accountId: 'ws-tfsa',
        transactionType: 'INTERNAL_CASH_TRANSFER_IN',
        totalAmount: 7000,
        currency: 'CAD',
        transactionDate: '2025-02-10',
      },
      {
        id: 't2',
        accountId: 'ws-tfsa',
        transactionType: 'INTERNAL_CASH_TRANSFER_OUT',
        totalAmount: -1000,
        currency: 'CAD',
        transactionDate: '2025-08-10',
      },
      {
        id: 't3',
        accountId: 'qt-tfsa',
        transactionType: 'CONTRIBUTION',
        totalAmount: 1000,
        currency: 'USD',
        transactionDate: '2026-03-01',
      },
      {
        id: 't4',
        accountId: 'ws-fhsa',
        transactionType: 'INTERNAL_CASH_TRANSFER_IN',
        totalAmount: 6000,
        currency: 'CAD',
        transactionDate: '2026-01-15',
      },
      {
        id: 't5',
        accountId: 'ws-resp',
        transactionType: 'INTERNAL_CASH_TRANSFER_IN',
        totalAmount: 2500,
        currency: 'CAD',
        transactionDate: '2025-05-01',
      },
      {
        id: 't6',
        accountId: 'ws-resp',
        transactionType: 'RESP_GRANT',
        totalAmount: 500,
        currency: 'CAD',
        transactionDate: '2025-06-01',
      },
      // Non-contribution noise
      {
        id: 't7',
        accountId: 'ws-tfsa',
        transactionType: 'FXT',
        totalAmount: -150,
        currency: 'CAD',
        transactionDate: '2026-04-01',
      },
      // Non-registered account ignored
      {
        id: 't8',
        accountId: 'ws-cash',
        transactionType: 'DEPOSIT',
        totalAmount: 9999,
        currency: 'CAD',
        transactionDate: '2026-04-01',
      },
    ];

    const res = buildRegisteredContributions({
      accounts,
      transactions,
      fxRate: { rate: 1.4 },
      targetCurrency: 'CAD',
    });

    expect(res.years).toEqual(['2026', '2025']);
    expect(res.byType.map((r) => r.accountType)).toEqual(['TFSA', 'FHSA', 'RESP']);

    const tfsa = res.byType.find((r) => r.accountType === 'TFSA');
    expect(tfsa.totalContributions).toBeCloseTo(8400, 2); // 7000 + (1000 * 1.4)
    expect(tfsa.totalWithdrawals).toBeCloseTo(1000, 2);
    expect(tfsa.netContributions).toBeCloseTo(7400, 2);
    expect(tfsa.byYearMap['2025'].contributions).toBeCloseTo(7000, 2);
    expect(tfsa.byYearMap['2026'].contributions).toBeCloseTo(1400, 2);

    const resp = res.byType.find((r) => r.accountType === 'RESP');
    expect(resp.totalContributions).toBeCloseTo(2500, 2);
    expect(resp.totalGrants).toBeCloseTo(500, 2);

    expect(res.totals.totalContributions).toBeCloseTo(8400 + 6000 + 2500, 2);
    expect(res.totals.earliestDate).toBe('2025-02-10');
    expect(tfsa.earliestDate).toBe('2025-02-10');
    expect(res.byAccountId['qt-tfsa'].totalContributions).toBeCloseTo(1400, 2);
    expect(res.byAccountId['qt-tfsa'].earliestDate).toBe('2026-03-01');
  });

  it('excludes institutional 146.16 transfers, in-kind stock moves, matched same-type transfers, and manually marked transfers while keeping cross-type Cash->TFSA deposits', () => {
    const accounts = [
      { id: 'ws-rrsp', brokerageName: 'Wealthsimple', accountName: 'WS RRSP', accountType: 'RRSP' },
      { id: 'qt-rrsp', brokerageName: 'Questrade', accountName: 'QT RRSP', accountType: 'RRSP' },
      { id: 'ws-tfsa', brokerageName: 'Wealthsimple', accountName: 'WS TFSA', accountType: 'TFSA' },
      { id: 'ws-cash', brokerageName: 'Wealthsimple', accountName: 'WS Cash', accountType: 'MSB' },
    ];

    const transactions = [
      // Institutional RRSP -> RRSP transfer recorded by Questrade as CONTRIBUTION with "146.16 TRANSFER"
      {
        id: 'rrsp-xfer-inst',
        accountId: 'qt-rrsp',
        transactionType: 'CONTRIBUTION',
        totalAmount: 20000,
        currency: 'CAD',
        description: 'WEALTHSIMPLE INVESTMENTS INC 146.16 TRANSFER',
        transactionDate: '2026-08-14',
      },
      // In-kind stock move into RRSP
      {
        id: 'rrsp-stock-move',
        accountId: 'qt-rrsp',
        transactionType: 'TRANSFER_IN',
        ticker: 'XEQT.TO',
        quantity: 50,
        totalAmount: 2150,
        currency: 'CAD',
        description: 'Transfer in-kind',
        transactionDate: '2026-08-14',
      },
      // Genuine RRSP cash contribution
      {
        id: 'rrsp-real',
        accountId: 'qt-rrsp',
        transactionType: 'CONTRIBUTION',
        totalAmount: 1700,
        currency: 'CAD',
        description: 'CON 5393686315',
        transactionDate: '2026-08-14',
      },
      // Same-type RRSP A -> RRSP B cash transfer pair within 2 days
      {
        id: 'rrsp-pair-out',
        accountId: 'ws-rrsp',
        transactionType: 'INTERNAL_CASH_TRANSFER_OUT',
        totalAmount: -5000,
        currency: 'CAD',
        description: 'INTERNAL_CASH_TRANSFER_OUT',
        transactionDate: '2026-05-01',
      },
      {
        id: 'rrsp-pair-in',
        accountId: 'qt-rrsp',
        transactionType: 'CONTRIBUTION',
        totalAmount: 5000,
        currency: 'CAD',
        description: 'Deposit',
        transactionDate: '2026-05-03',
      },
      // Opaque internal transfer user can mark manually (e.g. Wealthsimple RESP/RRSP cash move)
      {
        id: 'rrsp-manual-xfer',
        accountId: 'ws-rrsp',
        transactionType: 'INTERNAL_CASH_TRANSFER_IN',
        totalAmount: 12683.8,
        currency: 'CAD',
        description: 'INTERNAL_CASH_TRANSFER_IN',
        transactionDate: '2026-01-28',
      },
      // Cross-type Cash -> TFSA (non-registered -> TFSA) MUST stay a genuine TFSA contribution!
      {
        id: 'cash-out',
        accountId: 'ws-cash',
        transactionType: 'INTERNAL_CASH_TRANSFER_OUT',
        totalAmount: -3000,
        currency: 'CAD',
        description: 'INTERNAL_CASH_TRANSFER_OUT',
        transactionDate: '2026-06-01',
      },
      {
        id: 'tfsa-in-from-cash',
        accountId: 'ws-tfsa',
        transactionType: 'INTERNAL_CASH_TRANSFER_IN',
        totalAmount: 3000,
        currency: 'CAD',
        description: 'INTERNAL_CASH_TRANSFER_IN',
        transactionDate: '2026-06-01',
      },
    ];

    const autoOnly = buildRegisteredContributions({
      accounts,
      transactions,
      targetCurrency: 'CAD',
    });

    const rrspAuto = autoOnly.byType.find((r) => r.accountType === 'RRSP');
    const tfsaAuto = autoOnly.byType.find((r) => r.accountType === 'TFSA');

    // Only genuine $1,700 + unmarked $12,683.80 counted; $20k 146.16 + $2,150 in-kind + $5k pair excluded
    expect(rrspAuto.totalContributions).toBeCloseTo(14383.8, 2);
    expect(rrspAuto.totalWithdrawals).toBe(0);
    expect(rrspAuto.totalTransfers).toBeCloseTo(20000 + 2150 + 5000 + 5000, 2);
    // Cross-type Cash -> TFSA remains counted as a genuine TFSA contribution
    expect(tfsaAuto.totalContributions).toBeCloseTo(3000, 2);

    // Now manually mark the opaque $12,683.80 internal transfer as a transfer
    const withManual = buildRegisteredContributions({
      accounts,
      transactions,
      targetCurrency: 'CAD',
      excludedTransactionIds: ['rrsp-manual-xfer'],
    });
    const rrspManual = withManual.byType.find((r) => r.accountType === 'RRSP');
    expect(rrspManual.totalContributions).toBeCloseTo(1700, 2);
    expect(rrspManual.totalTransfers).toBeCloseTo(20000 + 2150 + 5000 + 5000 + 12683.8, 2);
  });

  it('attributes first-60-days RRSP contributions (Jan 1 - Mar 2) to the prior tax year while keeping TFSA/FHSA/RESP on calendar years', () => {
    expect(getRrspDeadlineForTaxYear(2023)).toBe('2024-02-29'); // leap year
    expect(getRrspDeadlineForTaxYear(2024)).toBe('2025-03-03'); // Sat Mar 1 -> Mon Mar 3
    expect(getRrspDeadlineForTaxYear(2025)).toBe('2026-03-02'); // Sun Mar 1 -> Mon Mar 2
    expect(getRrspDeadlineForTaxYear(2026)).toBe('2027-03-01');

    expect(getContributionYear('2026-02-28', 'RRSP')).toBe('2025');
    expect(getContributionYear('2026-03-02', 'RRSP')).toBe('2025');
    expect(getContributionYear('2026-03-03', 'RRSP')).toBe('2026');
    expect(getContributionYear('2026-02-15', 'TFSA')).toBe('2026');
    expect(getContributionYear('2026-02-15', 'FHSA')).toBe('2026');

    const res = buildRegisteredContributions({
      accounts: [
        { id: 'ws-rrsp', brokerageName: 'Wealthsimple', accountName: 'WS RRSP', accountType: 'RRSP' },
        { id: 'qt-rrsp', brokerageName: 'Questrade', accountName: 'QT RRSP', accountType: 'RRSP' },
        { id: 'ws-tfsa', brokerageName: 'Wealthsimple', accountName: 'WS TFSA', accountType: 'TFSA' },
      ],
      transactions: [
        {
          id: 'ws-f60-1',
          accountId: 'ws-rrsp',
          transactionType: 'INTERNAL_CASH_TRANSFER_IN',
          totalAmount: 2000,
          currency: 'CAD',
          transactionDate: '2026-02-28',
        },
        {
          id: 'ws-f60-2',
          accountId: 'ws-rrsp',
          transactionType: 'INTERNAL_CASH_TRANSFER_IN',
          totalAmount: 1049.11,
          currency: 'CAD',
          transactionDate: '2026-03-02',
        },
        {
          id: 'qt-2026-1',
          accountId: 'qt-rrsp',
          transactionType: 'CONTRIBUTION',
          totalAmount: 500,
          currency: 'CAD',
          transactionDate: '2026-07-22',
        },
        {
          id: 'tfsa-feb',
          accountId: 'ws-tfsa',
          transactionType: 'CONTRIBUTION',
          totalAmount: 1000,
          currency: 'CAD',
          transactionDate: '2026-02-15',
        },
      ],
    });

    const rrsp = res.byType.find((r) => r.accountType === 'RRSP');
    const tfsa = res.byType.find((r) => r.accountType === 'TFSA');

    // Wealthsimple Jan-Mar 2 entries land in 2025; only Questrade post-deadline lands in 2026
    expect(rrsp.byYearMap['2025'].contributions).toBeCloseTo(3049.11, 2);
    expect(rrsp.byYearMap['2026'].contributions).toBeCloseTo(500, 2);
    expect(res.byAccountId['ws-rrsp'].byYearMap['2026']).toBeUndefined();
    expect(res.byAccountId['ws-rrsp'].byYearMap['2025'].contributions).toBeCloseTo(3049.11, 2);
    expect(tfsa.byYearMap['2026'].contributions).toBeCloseTo(1000, 2);
  });

  it('honors database-persisted isTransferExcluded flags and excludedOverrides toggling', () => {
    const accounts = [
      { id: 'ws-rrsp', brokerageName: 'Wealthsimple', accountName: 'WS RRSP', accountType: 'RRSP' },
    ];
    const transactions = [
      {
        id: 'sweep-1',
        accountId: 'ws-rrsp',
        transactionType: 'INTERNAL_CASH_TRANSFER_IN',
        totalAmount: 4.77,
        currency: 'CAD',
        transactionDate: '2026-04-27',
        isTransferExcluded: true,
      },
      {
        id: 'sweep-2',
        accountId: 'ws-rrsp',
        transactionType: 'INTERNAL_CASH_TRANSFER_IN',
        totalAmount: 0.04,
        currency: 'CAD',
        transactionDate: '2026-04-28',
        isTransferExcluded: true,
      },
    ];

    const excluded = buildRegisteredContributions({ accounts, transactions });
    expect(excluded.byAccountId['ws-rrsp'].totalContributions).toBe(0);
    expect(excluded.byAccountId['ws-rrsp'].totalTransfers).toBeCloseTo(4.81, 2);

    const reIncluded = buildRegisteredContributions({
      accounts,
      transactions,
      excludedOverrides: { 'sweep-1': false },
    });
    expect(reIncluded.byAccountId['ws-rrsp'].totalContributions).toBeCloseTo(4.77, 2);
    expect(reIncluded.byAccountId['ws-rrsp'].totalTransfers).toBeCloseTo(0.04, 2);
  });

  it('normalizes Spousal RRSP / SRSP / Family RESP variants and merges manualEntries with override and additive modes', () => {
    expect(normalizeRegisteredType('Spousal RRSP')).toBe('RRSP');
    expect(normalizeRegisteredType('SRSP')).toBe('RRSP');
    expect(normalizeRegisteredType('Family RESP')).toBe('RESP');

    const accounts = [
      { id: 'ws-rrsp', brokerageName: 'Wealthsimple', accountName: 'Spousal RRSP', accountType: 'Spousal RRSP' },
    ];
    const transactions = [
      {
        id: 'tx-2025',
        accountId: 'ws-rrsp',
        transactionType: 'CONTRIBUTION',
        totalAmount: 5000,
        currency: 'CAD',
        transactionDate: '2025-09-01',
      },
    ];

    const manualEntries = [
      {
        id: 'm1',
        accountType: 'RRSP',
        taxYear: 2024,
        amount: 10000,
        withdrawals: 0,
        currency: 'CAD',
        mode: 'additive',
        source: 'cra_pdf',
      },
      {
        id: 'm2',
        accountType: 'RRSP',
        taxYear: 2025,
        amount: 8000,
        withdrawals: 0,
        currency: 'CAD',
        mode: 'override',
        source: 'cra_pdf',
      },
    ];

    const summary = buildRegisteredContributions({ accounts, transactions, manualEntries });
    const rrsp = summary.byType.find((g) => g.accountType === 'RRSP');

    expect(rrsp.byYearMap['2024'].contributions).toBe(10000);
    expect(rrsp.byYearMap['2024'].sourceMode).toBe('cra');
    expect(rrsp.byYearMap['2025'].autoContributions).toBe(5000);
    expect(rrsp.byYearMap['2025'].contributions).toBe(8000);
    expect(rrsp.byYearMap['2025'].sourceMode).toBe('cra');

    // Nothing else changes a total that the CRA states.
    const withManual = buildRegisteredContributions({
      accounts,
      transactions,
      manualEntries: [
        ...manualEntries,
        { id: 'm3', accountType: 'RRSP', taxYear: 2025, amount: 500, currency: 'CAD', mode: 'additive', source: 'manual' },
        { id: 'm4', accountType: 'RRSP', taxYear: 2025, amount: 900, currency: 'CAD', mode: 'override', source: 'manual' },
      ],
    }).byType.find((g) => g.accountType === 'RRSP');
    expect(withManual.byYearMap['2025'].contributions).toBe(8000);
    expect(rrsp.totalContributions).toBe(18000);
    expect(summary.totals.totalContributions).toBe(18000);
    expect(new Set(summary.years).size).toBe(summary.years.length);
    expect(summary.years).toEqual(['2025', '2024']);
  });
});
