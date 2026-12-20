import crypto from 'node:crypto';
import Papa from 'papaparse';

export const MAX_CSV_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_CSV_ROWS = 5000;

const VALID_CURRENCIES = new Set(['CAD', 'USD']);

function cleanNumber(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const cleaned = String(raw).replace(/[$,\s]/g, '');
  if (cleaned === '') return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

function parseDateIso(raw) {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  // Match YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : trimmed;
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function getField(row, candidates) {
  for (const key of candidates) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
      return String(row[key]).trim();
    }
    const lowerTarget = key.toLowerCase();
    for (const actualKey of Object.keys(row)) {
      if (actualKey.trim().toLowerCase() === lowerTarget) {
        const val = row[actualKey];
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          return String(val).trim();
        }
      }
    }
  }
  return '';
}

export function detectCsvPreset(headers = []) {
  const normalized = new Set(headers.map((h) => h.trim().toLowerCase()));

  if (normalized.has('transaction date') && normalized.has('action') && normalized.has('net amount')) {
    return { brokerage: 'Questrade', importType: 'transactions' };
  }
  if (normalized.has('qty') && (normalized.has('mkt val') || normalized.has('avg price'))) {
    return { brokerage: 'Questrade', importType: 'holdings' };
  }
  if (normalized.has('account type') && normalized.has('book value')) {
    return { brokerage: 'Wealthsimple', importType: 'holdings' };
  }
  if (normalized.has('date') && normalized.has('type') && normalized.has('amount')) {
    return { brokerage: 'Wealthsimple', importType: 'transactions' };
  }
  if (normalized.has('transaction_type') || normalized.has('transaction date') || normalized.has('action')) {
    return { brokerage: 'Generic', importType: 'transactions' };
  }
  return { brokerage: 'Generic', importType: 'holdings' };
}

export function buildCsvTransactionHash({
  accountName,
  transactionDate,
  transactionType,
  ticker,
  quantity,
  totalAmount,
  currency,
}) {
  const key = `csv:${accountName}:${transactionDate}:${transactionType}:${ticker}:${quantity}:${totalAmount}:${currency}`;
  return crypto.createHash('sha256').update(key).digest('hex');
}

export function parseAndValidateCsv({
  csvText,
  brokerageOverride = 'Auto',
  importTypeOverride = 'Auto',
  defaultAccountName = 'CSV Imported Account',
  existingTxHashes = new Set(),
  existingHoldingKeys = new Set(),
  account = null,
  isAlreadyInAccount = () => false,
}) {
  if (typeof csvText !== 'string' || csvText.trim().length === 0) {
    throw new Error('CSV file is empty.');
  }
  if (Buffer.byteLength(csvText, 'utf8') > MAX_CSV_BYTES) {
    throw new Error('CSV file exceeds the 2 MB size limit.');
  }

  const parsed = Papa.parse(csvText, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim(),
  });

  if (parsed.errors?.length > 0 && parsed.data.length === 0) {
    throw new Error(`CSV parse failed: ${parsed.errors[0].message}`);
  }

  const headers = parsed.meta?.fields || [];
  if (headers.length === 0) {
    throw new Error('CSV header row is missing.');
  }
  if (parsed.data.length > MAX_CSV_ROWS) {
    throw new Error(`CSV exceeds maximum allowed ${MAX_CSV_ROWS} rows.`);
  }

  const hasProblemColumn = headers.includes('Problem');
  const detected = detectCsvPreset(headers);
  const brokerage =
    brokerageOverride && brokerageOverride !== 'Auto' ? brokerageOverride : detected.brokerage;
  const importType =
    importTypeOverride && importTypeOverride !== 'Auto' ? importTypeOverride : detected.importType;

  const validRows = [];
  const duplicateRows = [];
  const invalidRows = [];
  const seenFileKeys = new Set();

  parsed.data.forEach((rawRow, idx) => {
    const rowNumber = idx + 2; // 1-based + header

    if (importType === 'holdings') {
      const ticker = getField(rawRow, ['Symbol', 'Ticker']).toUpperCase();
      const securityName = getField(rawRow, ['Description', 'Security Name', 'Name']) || ticker;
      const accountName =
        account?.account_name ||
        getField(rawRow, ['Account Name', 'Account', 'Account Type']) ||
        defaultAccountName;
      const currency = (getField(rawRow, ['Currency']) || 'CAD').toUpperCase();
      const qty = cleanNumber(getField(rawRow, ['Quantity', 'Qty', 'Units']));
      const avgCost = cleanNumber(
        getField(rawRow, ['Average Cost', 'Avg Price', 'Average Cost (Book Value)', 'Book Value'])
      );
      const price = cleanNumber(getField(rawRow, ['Price', 'Current Price']));
      const mktVal = cleanNumber(getField(rawRow, ['Market Value', 'Mkt Val']));
      const assetType = getField(rawRow, ['Asset Type', 'Type']) || 'Other';

      const errors = [];
      if (!ticker) errors.push('Missing ticker symbol');
      if (qty === null || Number.isNaN(qty) || qty <= 0) errors.push('Invalid quantity');
      if (!VALID_CURRENCIES.has(currency)) errors.push(`Unsupported currency "${currency}"`);
      if (Number.isNaN(avgCost)) errors.push('Invalid average cost');
      if (Number.isNaN(price)) errors.push('Invalid price');
      if (Number.isNaN(mktVal)) errors.push('Invalid market value');

      if (errors.length > 0) {
        invalidRows.push({ rowNumber, raw: rawRow, errors });
        return;
      }

      const key = `${accountName}:${ticker}:${currency}`;
      if (seenFileKeys.has(key) || existingHoldingKeys.has(key)) {
        duplicateRows.push({
          rowNumber,
          ticker,
          accountName,
          currency,
          reason: seenFileKeys.has(key)
            ? 'Duplicate holding row inside CSV'
            : 'Holding already exists in target account',
        });
        return;
      }
      seenFileKeys.add(key);

      const computedPrice =
        price !== null ? price : mktVal !== null && qty > 0 ? Number((mktVal / qty).toFixed(4)) : null;
      const computedMarketValue =
        mktVal !== null ? mktVal : computedPrice !== null ? Number((qty * computedPrice).toFixed(4)) : null;

      validRows.push({
        rowNumber,
        ticker,
        securityName,
        brokerageName: brokerage === 'Generic' ? 'CSV Import' : brokerage,
        accountName,
        assetType: ['Equity', 'ETF', 'Bond', 'Cash', 'Crypto', 'Real Estate'].includes(assetType)
          ? assetType
          : 'Other',
        quantity: qty,
        averageCost: avgCost,
        costBasisReliable: avgCost !== null && avgCost >= 0,
        currentPrice: computedPrice,
        marketValue: computedMarketValue,
        currency,
      });
    } else {
      const dateIso = parseDateIso(
        getField(rawRow, ['Transaction Date', 'Date', 'Settlement Date'])
      );
      const transactionType = getField(rawRow, ['Action', 'Type', 'Transaction Type']).toUpperCase();
      const ticker = getField(rawRow, ['Symbol', 'Ticker']).toUpperCase() || null;
      const accountName =
        account?.account_name || getField(rawRow, ['Account Name', 'Account']) || defaultAccountName;
      const currency = (getField(rawRow, ['Currency']) || 'CAD').toUpperCase();
      const qty = cleanNumber(getField(rawRow, ['Quantity', 'Qty', 'Units'])) ?? 0;
      const price = cleanNumber(getField(rawRow, ['Price'])) ?? 0;
      const fees = cleanNumber(getField(rawRow, ['Commission', 'Fees', 'Fee'])) ?? 0;
      const rawTotal = cleanNumber(getField(rawRow, ['Net Amount', 'Amount', 'Total', 'Total Amount']));
      const totalAmount =
        rawTotal !== null ? rawTotal : Number(((qty || 0) * (price || 0)).toFixed(4));
      const description =
        getField(rawRow, ['Description']) || `${transactionType} ${ticker || ''}`.trim();

      const errors = [];
      // Set by the reader of PDF statements, for a row that does not add up.
      const problem = getField(rawRow, ['Problem']);
      if (problem) errors.push(problem);
      if (!dateIso) errors.push('Invalid or missing transaction date');
      if (!transactionType) errors.push('Missing transaction action/type');
      if (!VALID_CURRENCIES.has(currency)) errors.push(`Unsupported currency "${currency}"`);
      if (Number.isNaN(qty) || Number.isNaN(price) || Number.isNaN(fees) || Number.isNaN(totalAmount)) {
        errors.push('Invalid numeric amount');
      }

      if (errors.length > 0) {
        invalidRows.push({ rowNumber, raw: rawRow, errors });
        return;
      }

      const identity = {
        // Two accounts can have the same name.
        accountName: account?.id || accountName,
        transactionDate: dateIso,
        transactionType,
        ticker: ticker || '',
        quantity: qty,
        totalAmount,
        currency,
      };
      let dedupHash = buildCsvTransactionHash(identity);
      // Statements do list the same purchase twice when it was made twice.
      if (hasProblemColumn) {
        for (let nth = 2; seenFileKeys.has(dedupHash); nth += 1) {
          dedupHash = buildCsvTransactionHash({ ...identity, currency: `${currency}:${nth}` });
        }
      }

      const inFile = seenFileKeys.has(dedupHash);
      const known =
        existingTxHashes.has(dedupHash) ||
        (!inFile && isAlreadyInAccount({ transactionDate: dateIso, transactionType, ticker, quantity: qty, totalAmount }));
      if (inFile || known) {
        seenFileKeys.add(dedupHash);
        duplicateRows.push({
          rowNumber,
          ticker,
          transactionDate: dateIso,
          transactionType,
          totalAmount,
          currency,
          reason: inFile ? 'Duplicate transaction inside CSV' : 'Transaction already imported',
        });
        return;
      }
      seenFileKeys.add(dedupHash);

      validRows.push({
        rowNumber,
        transactionDate: dateIso,
        transactionType,
        ticker,
        brokerageName: brokerage === 'Generic' ? 'CSV Import' : brokerage,
        accountName,
        quantity: qty,
        price,
        fees,
        totalAmount,
        currency,
        description,
        dedupHash,
      });
    }
  });

  return {
    brokerage,
    importType,
    totalRows: parsed.data.length,
    validRows,
    duplicateRows,
    invalidRows,
  };
}
