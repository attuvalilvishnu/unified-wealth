import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CsvImportModal } from '@/components/brokerage/CsvImportModal';
import { createTransactionMatcher, loadImportContext } from '@/lib/csv/existing';
import { parseAndValidateCsv } from '@/lib/csv/parser';
import { parseStatementText, statementToCsv } from '@/lib/csv/statement';
import { isPdf, readPdfLines } from '@/lib/pdf/lines';

// The layouts are those of published examples of real statements.
const WEALTHSIMPLE = `ORDER EXECUTION ONLY ACCOUNT 1/4
All figures in $CAD unless otherwise specified
Tax-Free Savings Account
Portfolio Equities
Canadian
BMO AGG Bond Index ETF ZAG 104.0000 104.0000 $15.45 CAD $1,606.80 $1,627.18
Vanguard US Total MKT Index ETF VUN 18.0000 18.0000 $79.76 CAD $1,435.68 $1,288.13
Foreign (The conversion rate used to convert your month-end Market Value to CAD is: $1USD = 1.2412 CAD)
Total $6,579.22 $6,202.20
Activity - Current period
Date Transaction Description Charged ($) Credit ($) Balance ($)
2021-10-01 CONT Contribution (executed at 2021-10-01) $0.00 $800.00 815.58
2021-10-04 DIV VUN - VUN-Vanguard US Total MKT Index ETF: Stock $0.00 $2.83 818.41
dividend distribution, received at 2021-10-04
2021-10-05 BUY ZAG - ZAG-BMO AGG Bond Index ETF: Bought 8.0000 $125.60 $0.00 692.81
shares (executed at 2021-10-01)
2021-10-05 BUY ZAG - ZAG-BMO AGG Bond Index ETF: Bought 8.0000 $125.60 $0.00 567.21
shares (executed at 2021-10-01)
2021-10-06 SELL AAPL - Apple Inc.: Sold 2.0000 shares (executed at 2021-10-05) $0.00 $400.00 967.21
2021-10-07 RECALL ZAG - BMO AGG: 4.0000 shares recalled $0.00 $0.00 967.21
2021-10-08 WD Withdrawal (executed at 2021-10-08) $100.00 $0.00 900.00
3/4
RRSP contributions are explained on the back`;

const QUESTRADE = `Account type: Individual TFSA
Transaction Settlement Activity
04-10-2025 04-11-2025 Buy .VEQT VANGUARD ALL-EQUITY ETF PORTFOLIO
ETF UNIT WE ACTED AS AGENT 50.0000 40.930 (2,046.50) - (2,046.50) - - - -
01-17-2023 01-19-2023 Buy .XEQT UNITS|WE ACTED AS AGENT|AVG PRICE - ASK 19 25.320 (481.08) (0.10) (481.18) - - - -
04-15-2025 04-15-2025 Contribution CONT 2025 - - - - 500.00 - - - -
04-16-2025 04-17-2025 Sell AAPL APPLE INC COM 2.0000 - - - - 200.00 400.00 - 400.00
04-20-2025 04-21-2025 Buy MSFT MICROSOFT CORP 3.0000 - - - - 100.00 (900.00) - (900.00)`;

const CONFIRMATION = `date (USD) Comm (USD) (USD) amount Net amount (USD)
15-07-25 16-07-25 30F9C7 Buy 96 IVLU A NY 32.71 (3,140.14) 0.00 0.00 0.00 (3,140.14)
Description ISHARES TRUST, ISHARES MSCI INTL VALUE FACTOR, ETF`;

const brief = ({ date, type, ticker, quantity, amount, currency }) =>
  [date, type, ticker, quantity, amount, currency].join(' ');

describe('statement reader', () => {
  it('reads a Wealthsimple statement and rejects what breaks the running balance', () => {
    const { brokerage, accountType, rows } = parseStatementText(WEALTHSIMPLE);
    expect([brokerage, accountType]).toEqual(['Wealthsimple', 'TFSA']);
    expect(rows.map(brief)).toEqual([
      '2021-10-01 CONTRIBUTION  0 800 CAD',
      '2021-10-04 DIVIDEND VUN.TO 0 2.83 CAD',
      '2021-10-01 BUY ZAG.TO 8 -125.6 CAD',
      '2021-10-01 BUY ZAG.TO 8 -125.6 CAD',
      '2021-10-05 SELL AAPL -2 400 CAD',
      '2021-10-08 WITHDRAWAL  0 -100 CAD',
    ]);
    expect(rows[2].price).toBe(15.7);
    expect(rows.map((row) => Boolean(row.problem))).toEqual([false, false, false, false, false, true]);
  });

  it('reads a Questrade statement and rejects a trade that does not add up', () => {
    const { brokerage, accountType, rows } = parseStatementText(QUESTRADE);
    expect([brokerage, accountType]).toEqual(['Questrade', 'TFSA']);
    expect(rows.map(brief)).toEqual([
      '2025-04-10 BUY VEQT.TO 50 -2046.5 CAD',
      '2023-01-17 BUY XEQT.TO 19 -481.18 CAD',
      '2025-04-15 CONTRIBUTION  0 500 CAD',
      '2025-04-16 SELL AAPL -2 400 USD',
      '2025-04-20 BUY MSFT 3 -900 USD',
    ]);
    expect(rows[1].fees).toBe(0.1);
    expect(rows.filter((row) => row.problem).map((row) => row.ticker)).toEqual(['MSFT']);
  });

  it('reads a Questrade trade confirmation', () => {
    const [row] = parseStatementText(CONFIRMATION).rows;
    expect(brief(row)).toBe('2025-07-15 BUY IVLU 96 -3140.14 USD');
    expect(row.problem).toBe('');
  });

  it('does not recognise another document', () => {
    expect(parseStatementText('Notice of assessment 2025\nTotal $1,000.00')).toBeNull();
  });
});

describe('importing a statement', () => {
  const account = { id: 'a1', account_name: 'TFSA' };
  const csvText = statementToCsv(parseStatementText(WEALTHSIMPLE).rows);
  const run = (options) =>
    parseAndValidateCsv({ csvText, brokerageOverride: 'Wealthsimple', importTypeOverride: 'transactions', account, ...options });

  it('keeps two equal purchases, leaves problems out, and adds nothing the second time', () => {
    const first = run();
    expect(first.validRows).toHaveLength(5);
    expect(first.invalidRows).toHaveLength(1);
    const again = run({ existingTxHashes: new Set(first.validRows.map((row) => row.dedupHash)) });
    expect(again.validRows).toHaveLength(0);
    expect(again.duplicateRows).toHaveLength(5);
  });

  it('skips what the synced account already has, once for each', () => {
    const synced = [
      { transaction_type: 'BUY', ticker: 'ZAG.TO', transaction_date: '2021-10-01', quantity: 8, total_amount: -125.6 },
      // In US dollars, and on the settlement date.
      { transaction_type: 'SELL', ticker: 'AAPL', transaction_date: '2021-10-07T00:00:00Z', quantity: -2, total_amount: 320 },
      { transaction_type: 'INTERNAL_CASH_TRANSFER_IN', ticker: null, transaction_date: '2021-10-02', total_amount: 800 },
      { transaction_type: 'DIVIDEND', ticker: 'VUN.TO', transaction_date: '2021-11-04', total_amount: 2.83 },
    ];
    const result = run({ isAlreadyInAccount: createTransactionMatcher(synced) });
    expect(result.validRows.map((row) => `${row.transactionType} ${row.ticker}`)).toEqual([
      'DIVIDEND VUN.TO', 'BUY ZAG.TO',
    ]);
  });

  it('compares with every transaction, not only the first 1,000', async () => {
    const all = Array.from({ length: 1905 }, (_, i) => ({ dedup_hash: `h${i}`, account_id: i % 2 ? 'a1' : 'a2' }));
    const result = (data) => ({ select: () => ({ eq: async () => ({ data }) }) });
    const supabase = {
      from: (table) => {
        if (table === 'investment_accounts') return result([account]);
        if (table === 'holdings') return result([]);
        const query = { select: () => query, eq: () => query, order: () => query, range: async (a, b) => ({ data: all.slice(a, b + 1) }) };
        return query;
      },
    };
    const context = await loadImportContext(supabase, 'u', 'a1');
    expect(context.existingTxHashes.size).toBe(1905);
    expect(context.accountTransactions).toHaveLength(952);
  });
});

/** A one-page PDF with a piece of text at every position. */
function makePdf(items) {
  const escape = (text) => text.replace(/[\\()]/g, '\\$&');
  const content = items.map(([x, y, text]) => `BT /F1 8 Tf ${x} ${y} Td (${escape(text)}) Tj ET`).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

describe('PDF file', () => {
  it('puts the columns of a real PDF back on one line', async () => {
    const bytes = makePdf([
      [40, 700, 'Tax-Free Savings Account'],
      [480, 660, '$125.60'], [540, 660, '$0.00'], [580, 660, '494.93'],
      [40, 660, '2021-10-05'], [100, 660, 'BUY'], [140, 660, 'ZAG - BMO AGG (CAD): Bought 8.0000'],
      [140, 650, 'shares (executed at 2021-10-01)'],
    ]);
    expect(isPdf(bytes)).toBe(true);
    expect(parseStatementText(await readPdfLines(bytes)).rows.map(brief)).toEqual([
      '2021-10-01 BUY ZAG 8 -125.6 CAD',
    ]);
  });
});

describe('import window', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('starts with PDF, picks the account of the statement and shows what will be added', async () => {
    const preview = {
      brokerage: 'Wealthsimple', importType: 'transactions', duplicateRows: [{}, {}], invalidRows: [],
      validRows: [{ rowNumber: 2, transactionDate: '2021-10-01', transactionType: 'BUY', ticker: 'ZAG.TO', quantity: 8, totalAmount: -125.6, currency: 'CAD' }],
    };
    const replies = {
      '/api/csv/statement': { brokerage: 'Wealthsimple', accountType: 'TFSA', csvText: 'x' },
      '/api/csv/preview': preview,
      '/api/csv/import': { importedRows: 1, duplicateRows: 2, rejectedRows: 0 },
    };
    const fetchMock = vi.fn(async (url) => ({ ok: true, json: async () => replies[url] }));
    vi.stubGlobal('fetch', fetchMock);
    const accounts = [
      { id: 'q', brokerageName: 'Questrade', accountType: 'TFSA', accountName: 'TFSA' },
      { id: 'w', brokerageName: 'Wealthsimple', accountType: 'TFSA', accountName: 'TFSA' },
    ];
    render(<CsvImportModal open accounts={accounts} onClose={() => {}} onImported={() => {}} />);
    expect(screen.getByRole('button', { name: 'PDF statement' })).toHaveAttribute('aria-pressed', 'true');

    const file = new File(['%PDF-'], 'statement.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('PDF statement', { selector: 'input' }), { target: { files: [file] } });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Account' })).toHaveValue('w'));
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText('2 already there')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Import 1' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Imported 1 rows (2 already there, 0 left out).');
    expect(JSON.parse(fetchMock.mock.calls.at(-1)[1].body)).toMatchObject({ accountId: 'w', brokerage: 'Wealthsimple' });

    fireEvent.click(screen.getByRole('button', { name: 'CSV file' }));
    expect(screen.getByText('Choose a statement from your brokerage (.csv)')).toBeInTheDocument();
  });
});
