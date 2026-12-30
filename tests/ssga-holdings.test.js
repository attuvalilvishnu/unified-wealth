import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { parseSsgaRows } from '@/lib/market/fundHoldings';
import { xlsxRows } from '@/lib/market/xlsxRows';

describe('State Street (SPDR) holdings files', () => {
  it('reads the cells of the first sheet, shared text and numbers alike', () => {
    const shared =
      '<sst><si><t>Ticker</t></si><si><t>AT&amp;T INC</t></si><si><r><t>Two </t></r><r><t>parts</t></r></si></sst>';
    const sheet =
      '<worksheet><sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>' +
      '<row r="2"><c r="B2"><v>7.5</v></c><c r="C2" t="s"><v>2</v></c></row>' +
      '</sheetData></worksheet>';
    const file = zipSync({
      'xl/sharedStrings.xml': strToU8(shared),
      'xl/worksheets/sheet1.xml': strToU8(sheet),
    });
    expect(xlsxRows(file)).toEqual([
      ['Ticker', '', 'AT&T INC'],
      ['', '7.5', 'Two parts'],
    ]);
  });

  it("takes the date and each stock's weight, leaving out lines with no ticker", () => {
    const { asOf, holdings } = parseSsgaRows([
      ['Fund Name:', 'SPDR S&P 500 ETF Trust'],
      ['Holdings:', 'As of 28-Dec-2026'],
      ['Name', 'Ticker', 'Identifier', 'SEDOL', 'Weight', 'Sector'],
      ['MICROSOFT CORP', 'MSFT', '1', '2', '5.39', '-'],
      ['APPLE INC', 'AAPL', '1', '2', '7.82', '-'],
      ['BERKSHIRE HATHAWAY INC CL B', 'BRK.B', '1', '2', '1.6', '-'],
      ['US DOLLAR', '-', '', '', '0.1', '-'],
      ['Past performance is no guarantee', '', '', '', '', ''],
    ]);
    expect(asOf).toBe('2026-12-28');
    expect(holdings.map((h) => [h.symbol, h.weightPct, h.link])).toEqual([
      ['AAPL', 7.82, 'AAPL'],
      ['MSFT', 5.39, 'MSFT'],
      ['BRK.B', 1.6, 'BRK-B'],
    ]);
  });
});
