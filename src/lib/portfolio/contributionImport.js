import Papa from 'papaparse';
import { convertCurrency } from './calculator';
import {
  classifyCashflowTransaction,
  entryPeriod,
  getContributionYear,
  isCraFinalEntry,
  normalizeRegisteredType,
} from './contributions';

export const MAX_CONTRIB_CSV_BYTES = 2 * 1024 * 1024;
export const MAX_CONTRIB_CSV_ROWS = 5000;

export const CONTRIBUTION_CSV_TEMPLATE = [
  'account_type,tax_year,amount,currency,withdrawals,institution,notes',
  'RRSP,2024,12000.00,CAD,0,Wealthsimple,2024 RRSP contribution from CRA / brokerage statement',
  'TFSA,2024,7000.00,CAD,0,Wealthsimple,2024 TFSA contribution',
  'FHSA,2024,8000.00,CAD,0,Wealthsimple,2024 FHSA contribution',
].join('\n');

function cleanNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (!value) return 0;
  let s = String(value).trim();
  const isParenNeg = s.startsWith('(') && s.endsWith(')');
  s = s.replace(/[$,()\sCADUSD]/gi, '');
  const num = Number.parseFloat(s);
  if (!Number.isFinite(num)) return 0;
  return isParenNeg ? -Math.abs(num) : num;
}

function getField(row, candidates) {
  const keys = Object.keys(row || {});
  for (const cand of candidates) {
    const exact = keys.find((k) => k.trim().toLowerCase() === cand.toLowerCase());
    if (exact && row[exact] !== undefined && String(row[exact]).trim() !== '') {
      return String(row[exact]).trim();
    }
  }
  return '';
}

function parseDateIso(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const parsed = Date.parse(s);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

/**
 * Parses either a Summary CSV (account_type, tax_year, amount, ...)
 * or a Brokerage Activity CSV (date, type/action/description, amount, account).
 */
export function parseContributionCsv(csvText) {
  const text = String(csvText || '').trim();
  if (!text) {
    return { format: 'unknown', rows: [], errors: ['CSV file is empty.'], warnings: [] };
  }
  if (text.length > MAX_CONTRIB_CSV_BYTES) {
    return {
      format: 'unknown',
      rows: [],
      errors: ['CSV file exceeds 2 MB limit.'],
      warnings: [],
    };
  }

  const parsed = Papa.parse(text, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) =>
      String(h || '')
        .trim()
        .toLowerCase(),
  });

  if (parsed.errors?.length > 0 && (!parsed.data || parsed.data.length === 0)) {
    return {
      format: 'unknown',
      rows: [],
      errors: [parsed.errors[0].message || 'Could not parse CSV.'],
      warnings: [],
    };
  }

  const rawRows = (parsed.data || []).slice(0, MAX_CONTRIB_CSV_ROWS);
  if (rawRows.length === 0) {
    return { format: 'unknown', rows: [], errors: ['No rows found in CSV.'], warnings: [] };
  }

  const headers = (parsed.meta?.fields || []).map((h) => h.toLowerCase());
  const isSummary =
    headers.some((h) => ['account_type', 'account type', 'registered_type', 'plan'].includes(h)) &&
    headers.some((h) => ['tax_year', 'year', 'contribution_year'].includes(h)) &&
    headers.some((h) => ['amount', 'contributions', 'contribution', 'total'].includes(h));

  const errors = [];
  const warnings = [];

  if (isSummary) {
    const rows = [];
    rawRows.forEach((raw, idx) => {
      const regType = normalizeRegisteredType(
        getField(raw, ['account_type', 'account type', 'registered_type', 'plan']),
      );
      const yr = Number.parseInt(getField(raw, ['tax_year', 'year', 'contribution_year']), 10);
      const amount = Math.abs(
        cleanNumber(getField(raw, ['amount', 'contributions', 'contribution', 'total'])),
      );
      const withdrawals = Math.abs(cleanNumber(getField(raw, ['withdrawals', 'withdrawal'])));
      const currencyRaw = getField(raw, ['currency', 'ccy']).toUpperCase();
      const currency = currencyRaw === 'USD' ? 'USD' : 'CAD';
      const institution = getField(raw, ['institution', 'brokerage', 'brokerage_name']);
      const description = getField(raw, ['notes', 'description', 'note']);

      if (!regType) {
        errors.push(`Row ${idx + 2}: unrecognized registered account type.`);
        return;
      }
      if (!Number.isFinite(yr) || yr < 1990 || yr > 2100) {
        errors.push(`Row ${idx + 2}: invalid tax year.`);
        return;
      }
      if (amount <= 0 && withdrawals <= 0) {
        warnings.push(`Row ${idx + 2}: skipped zero-dollar entry.`);
        return;
      }

      rows.push({
        accountType: regType,
        taxYear: yr,
        amount: Number(amount.toFixed(2)),
        withdrawals: Number(withdrawals.toFixed(2)),
        currency,
        institution,
        description: description || `CSV ${regType} ${yr}`,
        source: 'csv',
        confidence: 'high',
      });
    });

    return { format: 'summary', rows, errors, warnings };
  }

  // Brokerage Activity CSV path
  const aggregated = new Map();
  let matchedActivityCount = 0;

  rawRows.forEach((raw) => {
    const rawAccount = getField(raw, [
      'account',
      'account_type',
      'account type',
      'account_name',
      'account name',
    ]);
    const regType = normalizeRegisteredType(rawAccount);
    if (!regType) return;

    const dateStr = parseDateIso(
      getField(raw, [
        'date',
        'transaction_date',
        'transaction date',
        'trade date',
        'settlement date',
      ]),
    );
    if (!dateStr) return;

    const txType = getField(raw, ['type', 'transaction', 'action', 'activity', 'transaction_type']);
    const desc = getField(raw, ['description', 'notes', 'details']);
    const rawAmt = cleanNumber(getField(raw, ['amount', 'net amount', 'net', 'cash', 'value']));
    if (rawAmt === 0) return;

    const fakeTx = {
      transactionType: txType,
      description: desc || txType,
      amount: rawAmt,
      totalAmount: rawAmt,
      netAmount: rawAmt,
      symbol: getField(raw, ['symbol', 'ticker']),
    };

    const kind = classifyCashflowTransaction(fakeTx);
    if (kind !== 'contribution' && kind !== 'withdrawal') return;

    const taxYear = Number(getContributionYear(dateStr, regType));
    if (!Number.isFinite(taxYear)) return;

    const currencyRaw = getField(raw, ['currency', 'ccy']).toUpperCase();
    const currency = currencyRaw === 'USD' ? 'USD' : 'CAD';
    const institution = getField(raw, ['institution', 'brokerage', 'brokerage_name']);

    const key = `${regType}::${taxYear}::${currency}`;
    const bucket = aggregated.get(key) || {
      accountType: regType,
      taxYear,
      amount: 0,
      withdrawals: 0,
      currency,
      institution,
      description: `Brokerage CSV activity (${regType} ${taxYear})`,
      source: 'csv',
      confidence: 'high',
    };

    if (kind === 'contribution') {
      bucket.amount += Math.abs(rawAmt);
    } else {
      bucket.withdrawals += Math.abs(rawAmt);
    }
    if (!bucket.institution && institution) bucket.institution = institution;
    aggregated.set(key, bucket);
    matchedActivityCount += 1;
  });

  if (matchedActivityCount === 0) {
    errors.push(
      'Could not find registered contribution rows. Expected columns like account_type,tax_year,amount or brokerage activity columns (date, account, type/description, amount).',
    );
  }

  const rows = Array.from(aggregated.values())
    .map((r) => ({
      ...r,
      amount: Number(r.amount.toFixed(2)),
      withdrawals: Number(r.withdrawals.toFixed(2)),
    }))
    .sort((a, b) => b.taxYear - a.taxYear || a.accountType.localeCompare(b.accountType));

  return { format: 'activity', rows, errors, warnings };
}

/**
 * The preview row a candidate belongs to: its type and year, and for RRSP rows that are not a
 * CRA total, its kind (own or spousal) and period, each to be proved by its own receipt.
 */
export function candidateKey(item, craFinal = Boolean(item?.craFinal)) {
  const regType = item?.accountType === 'RPP' ? 'RPP' : normalizeRegisteredType(item?.accountType);
  const baseKey = `${regType}::${Number(item?.taxYear)}`;
  if (regType !== 'RRSP' || craFinal) return baseKey;
  const kind = /\bspousal\b/i.test(item?.description || '') ? 'spousal' : 'own';
  const period = entryPeriod(item);
  // Each brokerage's receipts apart too
  const from = String(item?.institution || '')
    .trim()
    .toLowerCase();
  // Several files uploaded at once: each receipt its own row, even of the same period
  const file = Number.isInteger(item?.fileIndex) ? `#${item.fileIndex}` : '';
  return `${baseKey}::${kind}${period ? `:${period}` : ''}${from ? `@${from}` : ''}${file}`;
}

const RECEIPT_SOURCES = new Set(['cra_pdf', 'cra_text', 'screenshot']);

/**
 * The saved entries an uploaded RRSP receipt was saved as before: the same broker, tax year,
 * kind (own or spousal), period and amount.
 */
export function findSavedReceipts(row, saved = []) {
  if (row?.accountType !== 'RRSP' || !RECEIPT_SOURCES.has(row.source)) return [];
  const from = String(row.institution || '')
    .trim()
    .toLowerCase();
  return (saved || []).filter(
    (entry) =>
      entry.accountType === 'RRSP' &&
      RECEIPT_SOURCES.has(entry.source) &&
      !isCraFinalEntry(entry) &&
      Number(entry.taxYear) === Number(row.taxYear) &&
      Math.abs(Number(entry.amount || 0) - Number(row.amount || 0)) < 0.01 &&
      String(entry.institution || '')
        .trim()
        .toLowerCase() === from &&
      String(entry.description || '')
        .trim()
        .toLowerCase() ===
        String(row.description || '')
          .trim()
          .toLowerCase(),
  );
}

const kindOf = (entry) => (/\bspousal\b/i.test(entry?.description || '') ? 'spousal' : 'own');

/** The saved receipts (PDFs) of the broker, tax year, kind and period of an RRSP row. */
export function savedReceiptsOfPeriod(row, saved = []) {
  const period = entryPeriod(row);
  if (row?.accountType !== 'RRSP' || !period) return [];
  const from = String(row.institution || '')
    .trim()
    .toLowerCase();
  if (!from) return [];
  return (saved || []).filter(
    (entry) =>
      entry.accountType === 'RRSP' &&
      entry.source === 'cra_pdf' &&
      !isCraFinalEntry(entry) &&
      Number(entry.taxYear) === Number(row.taxYear) &&
      entryPeriod(entry) === period &&
      kindOf(entry) === kindOf(row) &&
      String(entry.institution || '')
        .trim()
        .toLowerCase() === from,
  );
}

/**
 * Reconciles candidate uploaded/manual contribution rows against pure auto-synced
 * SnapTrade totals for each (accountType, taxYear).
 */
export function reconcileContributionRows({
  candidateRows = [],
  autoContributions = null,
  existingManualEntries = [],
  fxRate = null,
  targetCurrency = 'CAD',
  today = new Date(),
} = {}) {
  const rate = fxRate?.rate ?? (typeof fxRate === 'number' ? fxRate : null);
  const currency = targetCurrency === 'USD' ? 'USD' : 'CAD';
  const todayStr = today.toISOString().slice(0, 10);

  // A CRA total is final once its year is over. Until then new contributions still sync.
  const isFinal = (item, regType) =>
    Boolean(item.craFinal) && Number(item.taxYear) < Number(getContributionYear(todayStr, regType));
  const savedCraTotals = new Map();
  for (const entry of (existingManualEntries || []).filter(isCraFinalEntry)) {
    const key = `${normalizeRegisteredType(entry.accountType)}::${Number(entry.taxYear)}`;
    const amount = convertCurrency(
      Number(entry.amount || 0),
      entry.currency || 'CAD',
      currency,
      rate,
    );
    savedCraTotals.set(key, (savedCraTotals.get(key) || 0) + amount);
  }

  // The brokerages the synced amounts come from, by type: a document from another one (a
  // group plan such as Manulife) adds to them rather than being compared with them
  const syncedFrom = new Map();
  for (const typeGroup of autoContributions?.byType || []) {
    syncedFrom.set(
      typeGroup.accountType,
      (typeGroup.accounts || [])
        .map((a) => String(a.brokerageName || '').toLowerCase())
        .filter(Boolean),
    );
  }
  const isFromSynced = (row) => {
    const from = String(row.institution || '')
      .trim()
      .toLowerCase();
    const names = syncedFrom.get(row.accountType) || [];
    return !from || names.some((n) => n.includes(from) || from.includes(n));
  };

  const autoLookup = new Map();
  for (const typeGroup of autoContributions?.byType || []) {
    for (const yr of typeGroup.byYear || []) {
      autoLookup.set(`${typeGroup.accountType}::${yr.year}`, {
        contributions: Number(yr.autoContributions ?? yr.contributions ?? 0),
        withdrawals: Number(yr.autoWithdrawals ?? yr.withdrawals ?? 0),
      });
    }
  }

  const existingManualLookup = new Map();
  for (const entry of existingManualEntries || []) {
    const regType = normalizeRegisteredType(entry?.accountType);
    const taxYear = Number(entry?.taxYear);
    if (!regType || !Number.isFinite(taxYear)) continue;
    const key = `${regType}::${taxYear}`;
    const amt = convertCurrency(Number(entry.amount || 0), entry.currency || 'CAD', currency, rate);
    existingManualLookup.set(key, (existingManualLookup.get(key) || 0) + amt);
  }

  const grouped = new Map();
  for (const item of candidateRows || []) {
    // RPP: a pension plan's total so far, kept beside the room
    const regType =
      item?.accountType === 'RPP' ? 'RPP' : normalizeRegisteredType(item?.accountType);
    const taxYear = Number(item?.taxYear);
    if (!regType || !Number.isFinite(taxYear)) continue;

    const amt = convertCurrency(Number(item.amount || 0), item.currency || 'CAD', currency, rate);
    const wds = convertCurrency(
      Number(item.withdrawals || 0),
      item.currency || 'CAD',
      currency,
      rate,
    );
    const baseKey = `${regType}::${taxYear}`;
    const craFinal = isFinal(item, regType);
    // RRSP receipts stay apart by kind (own or spousal) and period, each to be proved by its own
    // receipt; a CRA total stands for the whole year
    const key = candidateKey(item, craFinal);
    // Other rows for the same year are not added to the total the CRA states.
    if (grouped.get(baseKey)?.craFinal && !craFinal) continue;
    if (craFinal) {
      for (const k of [...grouped.keys()]) {
        if ((k === baseKey || k.startsWith(`${baseKey}::`)) && !grouped.get(k).craFinal)
          grouped.delete(k);
      }
    }
    const current = grouped.get(key) || {
      key,
      baseKey,
      accountType: regType,
      taxYear,
      amount: 0,
      withdrawals: 0,
      currency,
      institution: item.institution || '',
      description: item.description || '',
      source: item.source || 'manual',
      confidence: item.confidence || 'high',
      explicitAction: item.action || (item.mode === 'override' ? 'override' : null),
      craFinal,
      fileIndex: Number.isInteger(item.fileIndex) ? item.fileIndex : null,
    };

    current.amount += amt;
    current.withdrawals += wds;
    if (!current.institution && item.institution) current.institution = item.institution;
    if (item.description && !current.description.includes(item.description)) {
      current.description = current.description
        ? `${current.description}; ${item.description}`
        : item.description;
    }
    grouped.set(key, current);
  }

  const rows = [];
  let newCount = 0;
  let matchedCount = 0;
  let mismatchCount = 0;
  let totalCandidateAmount = 0;

  for (const row of grouped.values()) {
    // A CRA total is of every brokerage, so it is always compared with them
    const autoBucket = ((row.craFinal || isFromSynced(row)) && autoLookup.get(row.baseKey)) || {
      contributions: 0,
      withdrawals: 0,
    };
    const autoAmount = Number(autoBucket.contributions || 0);
    const autoWithdrawals = Number(autoBucket.withdrawals || 0);
    const existingManualAmount = Number(existingManualLookup.get(row.baseKey) || 0);
    const candidateAmount = Number(row.amount.toFixed(2));
    const diff = Number((candidateAmount - autoAmount).toFixed(2));

    let status = 'new';
    let defaultAction = 'additive';

    if (autoAmount > 0 && Math.abs(diff) <= 1.0) {
      status = 'matched';
      defaultAction = 'skip';
      matchedCount += 1;
    } else if (autoAmount > 0) {
      status = 'mismatch';
      defaultAction = 'override';
      mismatchCount += 1;
    } else {
      status = 'new';
      defaultAction = 'additive';
      newCount += 1;
    }

    const savedCraTotal = savedCraTotals.get(row.baseKey);
    // A receipt saved before (the same broker, year, kind, period and amount): not added again.
    // Own and spousal receipts of one amount are two receipts.
    // A screenshot of a period whose receipts are saved: proved by them already
    const receipts =
      row.source === 'screenshot' ? savedReceiptsOfPeriod(row, existingManualEntries) : [];
    const receiptsTotal = receipts.length
      ? Number(receipts.reduce((sum, e) => sum + Number(e.amount || 0), 0).toFixed(2))
      : null;
    const duplicate =
      !row.craFinal &&
      (receipts.length > 0 || findSavedReceipts(row, existingManualEntries).length > 0);
    const alreadySaved =
      duplicate ||
      (row.craFinal &&
        savedCraTotal !== undefined &&
        Math.abs(savedCraTotal - candidateAmount) < 0.01);
    if (duplicate) {
      status = 'matched';
      defaultAction = 'skip';
    }
    // An RRSP receipt for a year the CRA already gave the total for: saved as a record of where
    // it went (and proof), while the CRA total keeps setting the room
    const recordOnly = !row.craFinal && savedCraTotal !== undefined && row.accountType === 'RRSP';
    if (recordOnly) {
      status = 'record';
      defaultAction = 'additive';
    }
    const lockedAction =
      alreadySaved || (!row.craFinal && savedCraTotal !== undefined && !recordOnly)
        ? 'skip'
        : row.craFinal
          ? 'override'
          : recordOnly
            ? 'additive'
            : null;
    if (lockedAction) defaultAction = lockedAction;

    totalCandidateAmount += candidateAmount;

    rows.push({
      key: row.key,
      accountType: row.accountType,
      taxYear: row.taxYear,
      amount: candidateAmount,
      withdrawals: Number(row.withdrawals.toFixed(2)),
      currency,
      institution: row.institution,
      description: row.description,
      source: row.source,
      confidence: row.confidence,
      autoAmount: Number(autoAmount.toFixed(2)),
      autoWithdrawals: Number(autoWithdrawals.toFixed(2)),
      existingManualAmount: Number(existingManualAmount.toFixed(2)),
      diff,
      status,
      defaultAction,
      craFinal: row.craFinal,
      alreadySaved,
      duplicate,
      // What the saved receipts of this period add up to, when a screenshot shows it
      receiptsTotal,
      fileIndex: row.fileIndex,
      lockedAction,
      recordOnly,
      action: lockedAction || row.explicitAction || defaultAction,
    });
  }

  rows.sort((a, b) => b.taxYear - a.taxYear || a.accountType.localeCompare(b.accountType));

  return {
    rows,
    summary: {
      totalRows: rows.length,
      newCount,
      matchedCount,
      mismatchCount,
      totalCandidateAmount: Number(totalCandidateAmount.toFixed(2)),
    },
  };
}
