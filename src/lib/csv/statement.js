import Papa from 'papaparse';

/**
 * Reads the activity of Wealthsimple statements, Questrade statements and Questrade trade
 * confirmations from the text of their PDF. Every row is checked against the statement's own sums
 * (running balance, quantity × price): one that does not add up gets a `problem` and is never
 * imported.
 */

const CURRENCY_ERROR = 'Does not match the running balance of the statement';

const ACCOUNT_TYPES = [
  ['TFSA', /tax[- ]free savings account|\bTFSA\b/i],
  ['FHSA', /first home savings account|\bFHSA\b/i],
  ['RESP', /education savings plan|\bRESP\b/i],
  ['RRSP', /retirement savings plan|\bRRSP\b/i],
];

function toNumber(token) {
  const text = String(token || '').replace(/[$,\s]/g, '');
  const number = Number(text.replace(/[()−-]/g, ''));
  return /^[(−-]/.test(text) ? -number : number;
}

const round = (value, digits = 4) => Number(value.toFixed(digits));
const near = (a, b, tolerance = 0.011) => Math.abs(a - b) <= tolerance;

/** The account type named first in the document, which is the one in its heading. */
function findAccountType(text) {
  const found = ACCOUNT_TYPES.map(([type, pattern]) => [type, text.search(pattern)])
    .filter(([, index]) => index >= 0)
    .sort((a, b) => a[1] - b[1]);
  return found[0]?.[0] || null;
}

const WEALTHSIMPLE_TYPES = {
  CONT: 'CONTRIBUTION',
  DIV: 'DIVIDEND',
  INT: 'INTEREST',
  FPLINT: 'INTEREST',
  WD: 'WITHDRAWAL',
  NRT: 'TAX',
  GRANT: 'RESP_GRANT',
  CESG: 'RESP_GRANT',
};

function wealthsimpleType(code, amount) {
  if (WEALTHSIMPLE_TYPES[code]) return WEALTHSIMPLE_TYPES[code];
  if (/^(EFT|AFT|E_TRF|DEP)/.test(code)) return amount < 0 ? 'WITHDRAWAL' : 'DEPOSIT';
  if (/^TRF/.test(code)) {
    return amount < 0 ? 'INTERNAL_CASH_TRANSFER_OUT' : 'INTERNAL_CASH_TRANSFER_IN';
  }
  return code;
}

// 2021-10-05 BUY ZAG - BMO AGG Bond Index ETF: Bought 8.0000 $125.60 $0.00 494.93
// shares (executed at 2021-10-01)
const MONEY = String.raw`[-−(]?\$?[\d,]+\.\d{2}\)?`;
const WEALTHSIMPLE_ROW = new RegExp(
  String.raw`^(\d{4}-\d{2}-\d{2}) ([A-Z][A-Z_]*) (.*?) ?(${MONEY}) (${MONEY}) [-−(]?\$?([\d,]+\.\d{2})\)?$`
);

function parseWealthsimple(lines, text) {
  const currency = text.match(/all figures in \$?\s?(CAD|USD)/i)?.[1]?.toUpperCase() || 'CAD';
  // The Canadian part of the holdings lists what trades in Toronto.
  const canadian = new Set();
  let inCanadian = false;
  for (const line of lines) {
    if (/^Canadian( Equities.*)?$/.test(line)) inCanadian = true;
    else if (/^(Foreign|US|Total|Activity)\b/.test(line)) inCanadian = false;
    const symbol = inCanadian && line.match(/ ([A-Z][A-Z.]*) [\d,]+\.\d+ [\d,]+\.\d+ \$/)?.[1];
    if (symbol) canadian.add(symbol);
  }

  const rows = [];
  let balance = null;
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(WEALTHSIMPLE_ROW);
    if (!match) {
      // Another table starts its own balance.
      if (/^Date Transaction Description/i.test(lines[i]) && /portfolio|account no/i.test(lines[i - 1] || '')) {
        balance = null;
      }
      continue;
    }
    const [, date, code, first, charged, credit, balanceText] = match;
    let description = first;
    // A long description goes on for a line or two under its row.
    for (let next = i + 1; next <= i + 2 && next < lines.length; next += 1) {
      const line = lines[next];
      if (/^\d{4}-\d{2}-\d{2}\b|^\d+ ?\/ ?\d+$|^Page\b|^Date Transaction/i.test(line)) break;
      if (!/shares|executed|received|distribution|record date|\)$/i.test(line)) {
        if (!/shares|executed|received|distribution|record date|\)$/i.test(lines[next + 1] || '')) break;
      }
      description += ` ${line}`;
    }
    description = description.trim();

    const amount = round(toNumber(credit) - Math.abs(toNumber(charged)), 2);
    const after = /[-−(]\$?[\d,]+\.\d{2}\)?$/.test(lines[i]) ? -toNumber(balanceText) : toNumber(balanceText);
    const problem = balance !== null && !near(balance + amount, after) ? CURRENCY_ERROR : '';
    balance = after;
    // Share lending and the like move no money.
    if (amount === 0) continue;

    const symbol = description.match(/^([A-Z][A-Z0-9.]*) - /)?.[1] || '';
    const type = wealthsimpleType(code, amount);
    const traded = /^(BUY|SELL)/.test(type);
    const shares = toNumber(description.match(/(?:Bought|Sold) ([\d,.]+) shares/i)?.[1]);
    const quantity = traded && shares > 0 ? (type.startsWith('SELL') ? -shares : shares) : 0;
    rows.push({
      date: description.match(/executed at (\d{4}-\d{2}-\d{2})/i)?.[1] || date,
      type: traded ? type.match(/^(BUY|SELL)/)[1] : type,
      ticker: symbol && canadian.has(symbol) ? `${symbol}.TO` : symbol,
      quantity,
      price: quantity ? round(Math.abs(amount / quantity)) : 0,
      fees: 0,
      amount,
      currency,
      description,
      problem: problem || (traded && !quantity ? 'The number of shares could not be read' : ''),
    });
  }
  return rows;
}

const QUESTRADE_TYPES = [
  [/^buy\b/i, 'BUY'],
  [/^sell\b/i, 'SELL'],
  [/^dividend reinvest\w*|^reinvest\w*/i, 'REI'],
  [/^dividends?\b/i, 'DIVIDEND'],
  [/^interest\b/i, 'INTEREST'],
  [/^contributions?\b/i, 'CONTRIBUTION'],
  [/^deposits?\b/i, 'DEPOSIT'],
  [/^withdrawals?\b/i, 'WITHDRAWAL'],
  [/^fx conversion\b|^foreign exchange\b/i, 'FXT'],
  [/^fees?( and rebates)?\b/i, 'FEE'],
  [/^non-?resident tax\b|^tax\b/i, 'TAX'],
];

function questradeType(text) {
  for (const [pattern, type] of QUESTRADE_TYPES) {
    if (pattern.test(text)) return { type, rest: text.replace(pattern, '').trim() };
  }
  const word = text.split(/\s+/)[0] || '';
  return { type: word.toUpperCase(), rest: text.slice(word.length).trim() };
}

/** Questrade marks what trades in Canada with a dot in front: ".XEQT". */
function questradeTicker(text) {
  const match = text.match(/^(\.)?([A-Z][A-Z0-9]{0,5}(?:\.[A-Z]{1,4})?)(?=\s|$)/);
  if (!match) return '';
  return match[1] ? `${match[2]}.TO` : match[2];
}

function checkTrade({ quantity, price, gross, fees, net }) {
  if (!near(Math.abs(quantity) * price, Math.abs(gross), 0.02 + Math.abs(gross) * 0.002)) {
    return 'Shares times price does not match the amount';
  }
  return near(gross + fees, net, 0.021) ? '' : 'Amount and commission do not match the total';
}

// Quantity, then price / gross / commission / net in CAD, then the same four in USD.
const CELL = String.raw`(?:\(?-?\$?[\d,]*\.?\d+\)?|[-–—])`;
const QUESTRADE_NUMBERS = new RegExp(String.raw`(?:^|\s)((?:${CELL}\s+){8}${CELL})$`);

function parseQuestradeStatement(lines) {
  const rows = [];
  const starts = /^(\d{2})-(\d{2})-(\d{4}) \d{2}-\d{2}-\d{4} (.+)$/;
  for (let i = 0; i < lines.length; i += 1) {
    const start = lines[i].match(starts);
    if (!start) continue;
    const [, month, day, year, first] = start;
    let description = '';
    let cells = null;
    // The numbers are on the first line of a row or on the last of its description.
    for (let next = i; next < Math.min(lines.length, i + 8); next += 1) {
      if (next > i && starts.test(lines[next])) break;
      const line = next === i ? first : lines[next];
      const numbers = line.match(QUESTRADE_NUMBERS);
      description += ` ${numbers ? line.slice(0, numbers.index) : line}`;
      if (numbers) {
        cells = numbers[1].split(/\s+/).map((cell) => (/\d/.test(cell) ? toNumber(cell) : null));
        break;
      }
    }
    const { type, rest } = questradeType(description.trim());
    const base = { date: `${year}-${month}-${day}`, type, description: rest.replace(/\|/g, ' ') };
    if (!cells) {
      rows.push({ ...base, ticker: '', problem: 'The amounts could not be read' });
      continue;
    }
    const [shares, ...money] = cells;
    const currency = money[3] !== null ? 'CAD' : 'USD';
    const [price, gross, fees, net] = currency === 'CAD' ? money.slice(0, 4) : money.slice(4);
    const ticker = questradeTicker(rest);
    const traded = type === 'BUY' || type === 'SELL' || type === 'REI';
    if (net === null) {
      rows.push({ ...base, ticker, problem: 'The amounts could not be read' });
      continue;
    }
    if (net === 0 && !shares) continue;
    const quantity = traded ? Math.abs(shares || 0) * (type === 'SELL' ? -1 : 1) : 0;
    rows.push({
      ...base,
      ticker: traded || type === 'DIVIDEND' || type === 'TAX' ? ticker : '',
      quantity,
      price: traded ? price || 0 : 0,
      fees: Math.abs(fees || 0),
      amount: net,
      currency,
      problem: traded
        ? checkTrade({ quantity, price: price || 0, gross: gross || 0, fees: fees || 0, net })
        : '',
    });
  }
  return rows;
}

// 15-07-25 16-07-25 30F9C7 Buy 96 IVLU A NY 32.71 (3,140.14) 0.00 0.00 0.00 (3,140.14)
function parseQuestradeConfirmation(lines, text) {
  const currency = text.match(/net amount \((CAD|USD)\)/i)?.[1]?.toUpperCase() || null;
  const money = String.raw`(\(?-?[\d,]+\.\d+\)?)`;
  const pattern = new RegExp(
    String.raw`^(\d{2})-(\d{2})-(\d{2}) \d{2}-\d{2}-\d{2} [A-Z0-9]+ (Buy|Sell) ([\d,.]+) +(\S+) .*?${money} ${money} ${money} ${money} ${money} ${money}$`
  );
  return lines.flatMap((line, index) => {
    const match = line.match(pattern);
    if (!match) return [];
    const [, day, month, year, side, shares, symbol, ...numbers] = match;
    const [price, gross, , , , net] = numbers.map(toNumber);
    const fees = round(numbers.slice(2, 5).reduce((sum, value) => sum + toNumber(value), 0));
    const type = side.toUpperCase();
    const quantity = toNumber(shares) * (type === 'SELL' ? -1 : 1);
    return [
      {
        date: `20${year}-${month}-${day}`,
        type,
        ticker: questradeTicker(symbol),
        quantity,
        price,
        fees: Math.abs(fees),
        amount: net,
        currency: currency || 'CAD',
        description: (lines[index + 1] || '').match(/^Description (.+)$/)?.[1] || symbol,
        problem: currency
          ? checkTrade({ quantity, price, gross, fees, net })
          : 'The currency could not be read',
      },
    ];
  });
}

/** Returns null when the text is not a statement this can read. */
export function parseStatementText(text) {
  const lines = String(text || '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const all = lines.join('\n');
  const wealthsimple = parseWealthsimple(lines, all);
  const questrade = wealthsimple.length
    ? []
    : [...parseQuestradeStatement(lines), ...parseQuestradeConfirmation(lines, all)];
  const rows = wealthsimple.length ? wealthsimple : questrade;
  if (rows.length === 0) return null;
  return {
    brokerage: wealthsimple.length ? 'Wealthsimple' : 'Questrade',
    accountType: findAccountType(all),
    rows,
  };
}

/** The rows in the columns parseAndValidateCsv reads, so a PDF is checked like any other import. */
export function statementToCsv(rows) {
  return Papa.unparse(
    rows.map((row) => ({
      'Transaction Date': row.date,
      Action: row.type,
      Symbol: row.ticker,
      Quantity: row.quantity ?? '',
      Price: row.price ?? '',
      Commission: row.fees ?? '',
      'Net Amount': row.amount ?? '',
      Currency: row.currency || 'CAD',
      Description: row.description,
      Problem: row.problem || '',
    }))
  );
}
