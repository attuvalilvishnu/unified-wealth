import { describe, expect, it } from 'vitest';
import {
  buildCsvTransactionHash,
  detectCsvPreset,
  MAX_CSV_BYTES,
  parseAndValidateCsv,
} from '@/lib/csv/parser';

describe('CSV parser, validator, and duplicate detector', () => {
  it('auto-detects Questrade and Wealthsimple holdings and transactions presets', () => {
    expect(detectCsvPreset(['Transaction Date', 'Action', 'Symbol', 'Net Amount'])).toEqual({
      brokerage: 'Questrade',
      importType: 'transactions',
    });
    expect(detectCsvPreset(['Symbol', 'Qty', 'Avg Price', 'Mkt Val', 'Currency'])).toEqual({
      brokerage: 'Questrade',
      importType: 'holdings',
    });
    expect(detectCsvPreset(['Account Type', 'Symbol', 'Quantity', 'Book Value'])).toEqual({
      brokerage: 'Wealthsimple',
      importType: 'holdings',
    });
    expect(detectCsvPreset(['Date', 'Type', 'Symbol', 'Amount'])).toEqual({
      brokerage: 'Wealthsimple',
      importType: 'transactions',
    });
  });

  it('parses valid Questrade holdings, flags invalid rows, and skips duplicates', () => {
    const csvText = [
      'Symbol,Description,Account Name,Qty,Avg Price,Price,Mkt Val,Currency',
      'XEQT.TO,iShares Core Equity,Questrade TFSA,100,30.50,34.25,3425.00,CAD',
      'XEQT.TO,iShares Core Equity,Questrade TFSA,100,30.50,34.25,3425.00,CAD',
      'VOO,Vanguard S&P 500,Questrade RRSP,10,450.00,540.00,5400.00,USD',
      ',Missing Ticker,Questrade TFSA,10,10,10,100,CAD',
      'BADCUR,Euro Equity,Questrade TFSA,5,10,12,60,EUR',
    ].join('\n');

    const result = parseAndValidateCsv({
      csvText,
      existingHoldingKeys: new Set(['Questrade RRSP:VOO:USD']),
    });

    expect(result.brokerage).toBe('Questrade');
    expect(result.importType).toBe('holdings');
    expect(result.validRows).toHaveLength(1);
    expect(result.validRows[0].ticker).toBe('XEQT.TO');
    expect(result.duplicateRows).toHaveLength(2);
    expect(result.invalidRows).toHaveLength(2);
    expect(result.invalidRows[0].errors).toContain('Missing ticker symbol');
    expect(result.invalidRows[1].errors[0]).toContain('Unsupported currency');
  });

  it('parses Wealthsimple transactions and deduplicates against existing hashes', () => {
    const existingHash = buildCsvTransactionHash({
      accountName: 'Wealthsimple TFSA',
      transactionDate: '2026-12-01',
      transactionType: 'BUY',
      ticker: 'VFV.TO',
      quantity: 5,
      totalAmount: -700,
      currency: 'CAD',
    });

    const csvText = [
      'Date,Type,Account,Symbol,Quantity,Price,Amount,Currency',
      '2026-12-01,BUY,Wealthsimple TFSA,VFV.TO,5,140,-700,CAD',
      '2026-12-05,DIVIDEND,Wealthsimple TFSA,TD.TO,0,0,125.50,CAD',
      'bad-date,BUY,Wealthsimple TFSA,TD.TO,1,80,-80,CAD',
    ].join('\n');

    const result = parseAndValidateCsv({
      csvText,
      existingTxHashes: new Set([existingHash]),
    });

    expect(result.brokerage).toBe('Wealthsimple');
    expect(result.importType).toBe('transactions');
    expect(result.validRows).toHaveLength(1);
    expect(result.validRows[0].transactionType).toBe('DIVIDEND');
    expect(result.duplicateRows).toHaveLength(1);
    expect(result.invalidRows).toHaveLength(1);
  });

  it('rejects empty or oversized CSV payloads', () => {
    expect(() => parseAndValidateCsv({ csvText: '   ' })).toThrow(/empty/i);
    const oversized = 'a'.repeat(MAX_CSV_BYTES + 10);
    expect(() => parseAndValidateCsv({ csvText: oversized })).toThrow(/2 MB/i);
  });
});
