import { convertCurrency } from './calculator';

export const REGISTERED_ACCOUNT_TYPES = ['TFSA', 'FHSA', 'RRSP', 'RESP'];
export const EXCLUDED_TRANSFER_STORAGE_KEY = 'uw_excluded_transfer_tx_ids';

const EMPTY_EXCLUDED_IDS = [];
let cachedExcludedRaw = null;
let cachedExcludedList = EMPTY_EXCLUDED_IDS;

export function getExcludedTransferIdsSnapshot() {
  if (typeof window === 'undefined') return EMPTY_EXCLUDED_IDS;
  try {
    const raw = window.localStorage.getItem(EXCLUDED_TRANSFER_STORAGE_KEY);
    if (!raw) {
      cachedExcludedRaw = null;
      cachedExcludedList = EMPTY_EXCLUDED_IDS;
      return EMPTY_EXCLUDED_IDS;
    }
    if (raw === cachedExcludedRaw) return cachedExcludedList;
    const parsed = JSON.parse(raw);
    cachedExcludedRaw = raw;
    cachedExcludedList = Array.isArray(parsed) ? parsed.map(String) : EMPTY_EXCLUDED_IDS;
    return cachedExcludedList;
  } catch {
    return EMPTY_EXCLUDED_IDS;
  }
}

export function getExcludedTransferIdsServerSnapshot() {
  return EMPTY_EXCLUDED_IDS;
}

export function subscribeExcludedTransferIds(callback) {
  if (typeof window === 'undefined') return () => {};
  const handler = () => callback();
  window.addEventListener('storage', handler);
  window.addEventListener('uw-excluded-transfers-changed', handler);
  return () => {
    window.removeEventListener('storage', handler);
    window.removeEventListener('uw-excluded-transfers-changed', handler);
  };
}

export function toggleExcludedTransferId(txId) {
  if (typeof window === 'undefined' || !txId) return;
  const idStr = String(txId);
  const current = getExcludedTransferIdsSnapshot();
  const next = current.includes(idStr) ? current.filter((x) => x !== idStr) : [...current, idStr];
  try {
    window.localStorage.setItem(EXCLUDED_TRANSFER_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event('uw-excluded-transfers-changed'));
  } catch {
    // Ignore storage errors
  }
}

const INSTITUTIONAL_TRANSFER_RE =
  /\b(146\.?16|t2033|t2151|rc721|aton|acats|in[- ]kind|account\s+transfer|institution(al)?\s+transfer|brokerage\s+transfer|direct\s+transfer)\b/i;

/**
 * A spousal RRSP: in this member's name, but paid into by their spouse, who deducts the
 * contributions on their own return. By account type (SnapTrade's SRRSP), name or description.
 */
export function isSpousalRrsp(item) {
  const text =
    `${item?.accountType || ''} ${item?.accountName || ''} ${item?.description || ''}`.toUpperCase();
  return /SPOUS|\bSRRSP\b|\bSRSP\b/.test(text);
}

export function normalizeRegisteredType(accountType) {
  const upper = String(accountType || '')
    .trim()
    .toUpperCase();
  if (!upper) return null;
  if (REGISTERED_ACCOUNT_TYPES.includes(upper)) return upper;
  if (/\b(SPOUSAL\s+RRSP|SRSP|RRSP)\b/.test(upper)) return 'RRSP';
  if (/\bFHSA\b/.test(upper)) return 'FHSA';
  if (/\bTFSA\b/.test(upper)) return 'TFSA';
  if (/\bRESP\b/.test(upper)) return 'RESP';
  return null;
}

/**
 * Returns the CRA RRSP deadline (60th day of taxYear + 1, rolled to Monday if weekend)
 * as YYYY-MM-DD. Contributions on or before this date count toward taxYear.
 */
export function getRrspDeadlineForTaxYear(taxYear) {
  const yr = Number(taxYear);
  if (!Number.isFinite(yr)) return null;
  const dt = new Date(Date.UTC(yr + 1, 0, 60));
  const dow = dt.getUTCDay();
  if (dow === 6) {
    dt.setUTCDate(dt.getUTCDate() + 2);
  } else if (dow === 0) {
    dt.setUTCDate(dt.getUTCDate() + 1);
  }
  return dt.toISOString().slice(0, 10);
}

/**
 * Maps a transaction date to its contribution year:
 * - RRSP follows the CRA first-60-days rule (Jan 1 – deadline counts toward prior tax year).
 * - TFSA, FHSA, and RESP use standard calendar years.
 */
/** A saved total that a CRA document states. It wins over every other figure for its year. */
export function isCraFinalEntry(entry) {
  return entry?.mode === 'override' && (entry.source === 'cra_pdf' || entry.source === 'cra_text');
}

const CRA_DOCUMENT_NAMES = [
  [/\bNOA\b/, 'CRA Notice of Assessment'],
  [/TFSA Summary/i, 'CRA TFSA summary'],
  [/FHSA/i, 'CRA FHSA statement'],
];

const isCraDescription = (entry) => /^(CRA |T4FHSA)/.test(entry?.description || '');

/** A broker's tax receipt or contribution screenshot (not a CRA document). */
function isBrokerDocument(entry) {
  if (isCraDescription(entry) || isCraFinalEntry(entry)) return false;
  if (entry.source === 'screenshot') return true;
  return (
    entry.source === 'cra_pdf' && (entry.accountType === 'RRSP' || entry.accountType === 'RPP')
  );
}

const money = (n) => Number(n || 0).toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });

function brokerDocumentCovers(rows) {
  return rows
    .map((row) => {
      const spousal = /\bspousal\b/i.test(row.description || '');
      const period = entryPeriod(row);
      return [
        `${spousal ? 'Spousal RRSP' : row.accountType} ${row.taxYear}`,
        period === 'first60' ? 'First 60 days' : period === 'rest' ? 'Mar–Dec' : '',
        money(row.amount),
      ]
        .filter(Boolean)
        .join(' · ');
    })
    .join(' · ');
}

function brokerDocumentName(rows) {
  const institution = rows.find((row) => row.institution)?.institution || 'Broker';
  if (rows.every((row) => row.source === 'screenshot'))
    return `${institution} contribution screenshot`;
  if (rows.every((row) => row.accountType === 'RPP')) return `${institution} pension statement`;
  const spousal = rows.every((row) => /\bspousal\b/i.test(row.description || ''));
  return `${institution} ${spousal ? 'spousal RRSP' : 'RRSP'} tax receipt`;
}

/**
 * The documents behind the saved contribution entries, newest first: CRA documents, broker tax
 * receipts and contribution screenshots. Entries of one upload are saved together and so share
 * their saved time; a newer upload replaces the same years.
 */
export function listCraImports(entries = []) {
  const uploads = new Map();
  for (const entry of entries) {
    // Receipts that are not a final CRA total are saved as 'csv' but keep their CRA description.
    const isDocument =
      entry.source === 'cra_pdf' ||
      entry.source === 'cra_text' ||
      entry.source === 'screenshot' ||
      (entry.source === 'csv' && isCraDescription(entry));
    if (!isDocument || !entry.createdAt) continue;
    uploads.set(entry.createdAt, [...(uploads.get(entry.createdAt) || []), entry]);
  }
  return [...uploads]
    .map(([createdAt, rows]) => {
      if (rows.every(isBrokerDocument)) {
        return {
          id: `cra-${createdAt}`,
          name: brokerDocumentName(rows),
          pasted: false,
          broker: true,
          covers: brokerDocumentCovers(rows),
          savedCount: rows.length,
          institution: rows[0].institution || '',
          // Read from a screenshot: not proof until the receipt is uploaded
          fromScreenshot: rows.every((row) => row.source === 'screenshot'),
          createdAt,
        };
      }
      const yearsByType = new Map();
      for (const { accountType, taxYear } of rows) {
        yearsByType.set(accountType, [
          ...new Set([...(yearsByType.get(accountType) || []), taxYear]),
        ]);
      }
      const name = CRA_DOCUMENT_NAMES.find(([pattern]) =>
        rows.some((row) => pattern.test(row.description || '')),
      );
      return {
        id: `cra-${createdAt}`,
        name: name?.[1] || 'CRA document',
        pasted: rows.every((row) => row.source === 'cra_text'),
        covers: [...yearsByType]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([type, years]) => `${type} ${years.sort((a, b) => a - b).join(', ')}`)
          .join(' · '),
        savedCount: rows.length,
        createdAt,
      };
    })
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

export function getContributionYear(dateStr, registeredType) {
  const raw = String(dateStr || '').trim();
  const match = raw.match(/^(\d{4})(?:-(\d{2})-(\d{2}))?/);
  if (!match) return null;
  const calYear = Number(match[1]);
  if (registeredType === 'RRSP' && match[2] && match[3]) {
    const cleanDate = `${match[1]}-${match[2]}-${match[3]}`;
    const priorDeadline = getRrspDeadlineForTaxYear(calYear - 1);
    if (priorDeadline && cleanDate <= priorDeadline) {
      return String(calYear - 1);
    }
  }
  return String(calYear);
}

// Government money paid into an RESP: the Canada Education Savings Grant (basic and additional),
// the Canada Learning Bond and the provincial grants (BC, Quebec), by type or as the broker
// describes them.
const RESP_GRANT_TYPES = new Set(['RESP_GRANT', 'GRANT', 'CESG', 'CLB', 'GOVERNMENT_GRANT']);
const RESP_GRANT_TEXT =
  /\b(cesg|a-?cesg|clb|bctesg|qesi|resp\s*grant|government\s*(grant|contribution)|education\s*savings\s*grant|canada\s*learning\s*bond)\b/i;

export function classifyCashflowTransaction(tx) {
  if (!tx) return null;
  const type = String(tx.transactionType || '')
    .trim()
    .toUpperCase();
  const desc = String(tx.description || '').trim();
  const amount = Number(tx.totalAmount || 0);
  const hasTicker = Boolean(String(tx.ticker || '').trim());
  const hasQty = Math.abs(Number(tx.quantity || 0)) > 0;

  if (RESP_GRANT_TYPES.has(type) || RESP_GRANT_TEXT.test(desc)) {
    return amount !== 0 ? 'grant' : null;
  }

  const isCashflowType =
    type === 'CONTRIBUTION' ||
    type === 'DEPOSIT' ||
    type === 'WITHDRAWAL' ||
    type === 'INTERNAL_CASH_TRANSFER_IN' ||
    type === 'INTERNAL_CASH_TRANSFER_OUT' ||
    type === 'TRANSFER_IN' ||
    type === 'TRANSFER_OUT' ||
    type === 'TRANSFER';

  if (!isCashflowType) {
    return null;
  }

  // In-kind stock/ETF transfers or explicit TRANSFER activities are never cash contributions
  if (type === 'TRANSFER' || hasTicker || hasQty) {
    return 'transfer';
  }

  const isLiteralInternalCashLabel =
    desc.toUpperCase() === 'INTERNAL_CASH_TRANSFER_IN' ||
    desc.toUpperCase() === 'INTERNAL_CASH_TRANSFER_OUT';

  if (!isLiteralInternalCashLabel) {
    if (INSTITUTIONAL_TRANSFER_RE.test(desc)) {
      return 'transfer';
    }
    if (
      (type === 'CONTRIBUTION' ||
        type === 'DEPOSIT' ||
        type === 'TRANSFER_IN' ||
        type === 'TRANSFER_OUT') &&
      /\btransfer\b/i.test(desc)
    ) {
      return 'transfer';
    }
  }

  if (
    type === 'CONTRIBUTION' ||
    type === 'DEPOSIT' ||
    type === 'INTERNAL_CASH_TRANSFER_IN' ||
    type === 'TRANSFER_IN'
  ) {
    if (!Number.isFinite(amount) || amount === 0) return null;
    return amount > 0 ? 'contribution' : 'withdrawal';
  }

  if (type === 'WITHDRAWAL' || type === 'INTERNAL_CASH_TRANSFER_OUT' || type === 'TRANSFER_OUT') {
    if (!Number.isFinite(amount) || amount === 0) return null;
    return 'withdrawal';
  }

  return null;
}

const CESG_RATE = 0.2;
// A grant that arrives from January to April may be for the year before
const LATE_GRANT_MONTHS = 4;

/**
 * Sets the year(s) each RESP grant counts for, keeping the year it arrived as `receivedYear`.
 * The CESG is paid in the weeks after a contribution, so per account, in date order: a grant counts
 * for the year it arrived up to 20% of that year's contributions made before its month, less what
 * earlier grants already took; what is over, early in the year, counts for the year before (a
 * December contribution's grant, or one the records here do not show). `parts` lists the split;
 * `year` is the year that got the most of it.
 */
export function attributeGrantsToContributionYears(entries) {
  const byAccount = new Map();
  for (const entry of entries) {
    if (entry.accountType !== 'RESP' || (entry.kind !== 'grant' && entry.kind !== 'contribution'))
      continue;
    if (!byAccount.has(entry.accountId)) byAccount.set(entry.accountId, []);
    byAccount.get(entry.accountId).push(entry);
  }
  for (const list of byAccount.values()) {
    const contributions = list.filter((e) => e.kind === 'contribution');
    const grants = list
      .filter((e) => e.kind === 'grant')
      .sort((a, b) => a.dateStr.localeCompare(b.dateStr));
    const grantedByYear = new Map();
    for (const grant of grants) {
      const year = grant.dateStr.slice(0, 4);
      const monthStart = `${grant.dateStr.slice(0, 7)}-01`;
      const earnedBefore =
        contributions
          .filter((c) => c.dateStr.slice(0, 4) === year && c.dateStr < monthStart)
          .reduce((sum, c) => sum + c.amount, 0) * CESG_RATE;
      const room = Math.max(0, earnedBefore - (grantedByYear.get(year) || 0));
      const lastYearHad = contributions.some(
        (c) => c.dateStr.slice(0, 4) === String(Number(year) - 1),
      );
      const early = lastYearHad && Number(grant.dateStr.slice(5, 7)) <= LATE_GRANT_MONTHS;
      const thisYear = early ? Math.min(grant.amount, room) : grant.amount;
      const lastYear = grant.amount - thisYear;
      const parts = [
        ...(thisYear > 0.005 ? [{ year, amount: thisYear }] : []),
        ...(lastYear > 0.005 ? [{ year: String(Number(year) - 1), amount: lastYear }] : []),
      ];
      grantedByYear.set(year, (grantedByYear.get(year) || 0) + thisYear);
      grant.parts = parts;
      grant.receivedYear = year;
      grant.year = parts.reduce(
        (best, part) => (part.amount > best.amount ? part : best),
        parts[0],
      ).year;
    }
  }
  return entries;
}

function makeEmptyYearBucket(year) {
  return {
    year,
    contributions: 0,
    withdrawals: 0,
    net: 0,
    grants: 0,
    transfers: 0,
    autoContributions: 0,
    autoWithdrawals: 0,
    manualContributions: 0,
    sourceMode: 'auto',
    manualEntries: [],
  };
}

function finalizeYearMap(byYearMap) {
  const byYear = Object.values(byYearMap)
    .map((entry) => ({
      ...entry,
      net: entry.contributions - entry.withdrawals,
    }))
    .sort((a, b) => Number(b.year) - Number(a.year));
  const finalizedMap = {};
  for (const row of byYear) {
    finalizedMap[row.year] = row;
  }
  return { byYear, byYearMap: finalizedMap };
}

function daysBetween(dateA, dateB) {
  const t1 = Date.parse(`${dateA}T00:00:00Z`);
  const t2 = Date.parse(`${dateB}T00:00:00Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return Number.POSITIVE_INFINITY;
  return Math.abs(t1 - t2) / (24 * 60 * 60 * 1000);
}

/**
 * Aggregates annual and all-time contributions, withdrawals, net contributions,
 * excluded account-to-account transfers, and RESP government grants for
 * Canadian registered accounts (TFSA, FHSA, RRSP, RESP).
 */
const sameName = (a, b) =>
  String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const isSpousalText = (text) => /\bspous/i.test(String(text || ''));

/**
 * The account a saved entry was paid into: one of the broker it names, the spousal one for a
 * spousal entry (by its name), else the other one; none when that is not clear.
 */
export function accountForEntry(entry, accounts = []) {
  if (!entry?.institution) return null;
  const ofBroker = accounts.filter((a) => sameName(a.brokerageName, entry.institution));
  if (ofBroker.length === 0) return null;
  const spousal = isSpousalText(entry.description);
  const named = ofBroker.filter(
    (a) => isSpousalText(`${a.accountId} ${a.accountName}`) === spousal,
  );
  if (named.length === 1) return named[0];
  return ofBroker.length === 1 && !spousal ? ofBroker[0] : null;
}

export function buildRegisteredContributions({
  accounts = [],
  transactions = [],
  manualEntries = [],
  fxRate = null,
  targetCurrency = 'CAD',
  excludedTransactionIds = [],
  excludedOverrides = {},
} = {}) {
  const rate = fxRate?.rate ?? (typeof fxRate === 'number' ? fxRate : null);
  const currency = targetCurrency === 'USD' ? 'USD' : 'CAD';
  const excludedSet =
    excludedTransactionIds instanceof Set
      ? excludedTransactionIds
      : new Set(excludedTransactionIds || []);

  const registeredByAccountId = new Map();
  const typeGroups = new Map();

  for (const acct of accounts || []) {
    const regType = normalizeRegisteredType(acct?.accountType);
    if (!regType || !acct?.id) continue;

    if (!typeGroups.has(regType)) {
      typeGroups.set(regType, {
        accountType: regType,
        accountsMap: new Map(),
        yearMap: {},
        totalContributions: 0,
        totalWithdrawals: 0,
        totalGrants: 0,
        totalTransfers: 0,
        earliestDate: null,
        transactions: [],
      });
    }

    const acctEntry = {
      accountId: acct.id,
      accountName: acct.accountName || regType,
      brokerageName: acct.brokerageName || 'Brokerage',
      accountType: regType,
      totalContributions: 0,
      totalWithdrawals: 0,
      netContributions: 0,
      totalGrants: 0,
      totalTransfers: 0,
      earliestDate: null,
      yearMap: {},
    };

    registeredByAccountId.set(acct.id, { account: acctEntry, registeredType: regType });
    typeGroups.get(regType).accountsMap.set(acct.id, acctEntry);
  }

  // Pass 1: Collect classified cashflow & transfer entries for registered accounts
  const entries = [];
  for (const tx of transactions || []) {
    const target = registeredByAccountId.get(tx?.accountId);
    if (!target) continue;

    const { account: acctEntry, registeredType } = target;
    const typeGroup = typeGroups.get(registeredType);
    const txDateStr = String(tx?.transactionDate || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(txDateStr)) {
      if (!acctEntry.earliestDate || txDateStr < acctEntry.earliestDate) {
        acctEntry.earliestDate = txDateStr;
      }
      if (!typeGroup.earliestDate || txDateStr < typeGroup.earliestDate) {
        typeGroup.earliestDate = txDateStr;
      }
    }

    const baseKind = classifyCashflowTransaction(tx);
    if (!baseKind) continue;

    const year = getContributionYear(txDateStr || tx?.transactionDate, registeredType);
    if (!year) continue;

    const rawAbs = Math.abs(Number(tx.totalAmount || 0));
    const converted = convertCurrency(rawAbs, tx.currency || 'CAD', currency, rate);
    const amount = converted !== null ? converted : rawAbs;
    if (baseKind !== 'transfer' && (!Number.isFinite(amount) || amount === 0)) {
      continue;
    }

    const txId = tx?.id ? String(tx.id) : null;
    const hasOverride = Boolean(
      txId && excludedOverrides && Object.prototype.hasOwnProperty.call(excludedOverrides, txId),
    );
    const isExcludedFlag = hasOverride
      ? Boolean(excludedOverrides[txId])
      : Boolean(tx?.isTransferExcluded) || Boolean(txId && excludedSet.has(txId));
    const isManualTransfer =
      isExcludedFlag && (baseKind === 'contribution' || baseKind === 'withdrawal');

    const kind = isManualTransfer ? 'transfer' : baseKind;
    const isAutoTransfer = baseKind === 'transfer';

    entries.push({
      id: txId || `${acctEntry.accountId}-${txDateStr}-${entries.length}`,
      tx,
      accountId: acctEntry.accountId,
      accountName: acctEntry.accountName,
      brokerageName: acctEntry.brokerageName,
      accountType: registeredType,
      dateStr: txDateStr,
      year,
      transactionType: String(tx.transactionType || '').toUpperCase(),
      description: String(tx.description || tx.transactionType || ''),
      amount,
      kind,
      isManualTransfer,
      isAutoTransfer,
      matchedPair: false,
    });
  }

  // Pass 2: Automatically match same-type account-to-account cash transfer pairs (e.g. RRSP A -> RRSP B)
  for (const regType of REGISTERED_ACCOUNT_TYPES) {
    const typeWithdrawals = entries.filter(
      (e) => e.accountType === regType && e.kind === 'withdrawal' && e.dateStr,
    );
    const typeContributions = entries.filter(
      (e) => e.accountType === regType && e.kind === 'contribution' && e.dateStr,
    );
    const usedContribs = new Set();

    for (const w of typeWithdrawals) {
      let bestMatch = null;
      let bestDays = Number.POSITIVE_INFINITY;
      for (const c of typeContributions) {
        if (usedContribs.has(c.id)) continue;
        if (c.accountId === w.accountId) continue;
        if (Math.abs(c.amount - w.amount) > 0.05) continue;
        const diff = daysBetween(w.dateStr, c.dateStr);
        if (diff <= 5 && diff < bestDays) {
          bestDays = diff;
          bestMatch = c;
        }
      }
      if (bestMatch) {
        usedContribs.add(bestMatch.id);
        w.kind = 'transfer';
        w.isAutoTransfer = true;
        w.matchedPair = true;
        bestMatch.kind = 'transfer';
        bestMatch.isAutoTransfer = true;
        bestMatch.matchedPair = true;
      }
    }
  }

  // Pass 2b: An RESP grant counts for the year of the contributions it was paid on, not the day it
  // arrived: the CESG (20% of a contribution) comes some weeks later, so a December contribution's
  // grant often lands in January or February.
  attributeGrantsToContributionYears(entries);

  // Pass 3: Aggregate per account, per registered type, and overall totals
  const allYearsSet = new Set();
  const totalsYearMap = {};
  let grandContributions = 0;
  let grandWithdrawals = 0;
  let grandGrants = 0;
  let grandTransfers = 0;
  let overallEarliestDate = null;

  for (const group of typeGroups.values()) {
    if (group.earliestDate && (!overallEarliestDate || group.earliestDate < overallEarliestDate)) {
      overallEarliestDate = group.earliestDate;
    }
  }

  for (const entry of entries) {
    allYearsSet.add(entry.year);

    const target = registeredByAccountId.get(entry.accountId);
    const acctEntry = target.account;
    const typeGroup = typeGroups.get(entry.accountType);

    if (!acctEntry.yearMap[entry.year])
      acctEntry.yearMap[entry.year] = makeEmptyYearBucket(entry.year);
    if (!typeGroup.yearMap[entry.year])
      typeGroup.yearMap[entry.year] = makeEmptyYearBucket(entry.year);
    if (!totalsYearMap[entry.year]) totalsYearMap[entry.year] = makeEmptyYearBucket(entry.year);

    if (entry.kind === 'contribution') {
      acctEntry.totalContributions += entry.amount;
      acctEntry.yearMap[entry.year].contributions += entry.amount;
      typeGroup.totalContributions += entry.amount;
      typeGroup.yearMap[entry.year].contributions += entry.amount;
      grandContributions += entry.amount;
      totalsYearMap[entry.year].contributions += entry.amount;
    } else if (entry.kind === 'withdrawal') {
      acctEntry.totalWithdrawals += entry.amount;
      acctEntry.yearMap[entry.year].withdrawals += entry.amount;
      typeGroup.totalWithdrawals += entry.amount;
      typeGroup.yearMap[entry.year].withdrawals += entry.amount;
      grandWithdrawals += entry.amount;
      totalsYearMap[entry.year].withdrawals += entry.amount;
    } else if (entry.kind === 'grant') {
      acctEntry.totalGrants += entry.amount;
      typeGroup.totalGrants += entry.amount;
      grandGrants += entry.amount;
      // A grant may be split between the year it arrived and the year before
      for (const part of entry.parts || [{ year: entry.year, amount: entry.amount }]) {
        allYearsSet.add(part.year);
        for (const map of [acctEntry.yearMap, typeGroup.yearMap, totalsYearMap]) {
          if (!map[part.year]) map[part.year] = makeEmptyYearBucket(part.year);
          map[part.year].grants += part.amount;
        }
      }
    } else if (entry.kind === 'transfer') {
      acctEntry.totalTransfers += entry.amount;
      acctEntry.yearMap[entry.year].transfers += entry.amount;
      typeGroup.totalTransfers += entry.amount;
      typeGroup.yearMap[entry.year].transfers += entry.amount;
      grandTransfers += entry.amount;
      totalsYearMap[entry.year].transfers += entry.amount;
    }

    typeGroup.transactions.push({
      id: entry.id,
      rawId: entry.tx?.id ? String(entry.tx.id) : null,
      accountId: entry.accountId,
      accountName: entry.accountName,
      brokerageName: entry.brokerageName,
      accountType: entry.accountType,
      transactionDate: entry.dateStr,
      year: entry.year,
      transactionType: entry.transactionType,
      description: entry.description,
      amount: entry.amount,
      kind: entry.kind,
      // A grant split between the year it arrived and the year before
      ...(entry.parts ? { parts: entry.parts } : {}),
      isManualTransfer: entry.isManualTransfer,
      isAutoTransfer: entry.isAutoTransfer,
    });
  }

  // Capture pure auto-synced totals per year before applying manual/CRA overrides
  for (const group of typeGroups.values()) {
    group.autoContributions = group.totalContributions;
    group.manualContributions = 0;
    group.manualEntries = [];
    for (const yrBucket of Object.values(group.yearMap)) {
      yrBucket.autoContributions = yrBucket.contributions;
      yrBucket.autoWithdrawals = yrBucket.withdrawals;
      yrBucket.sourceMode = 'auto';
    }
  }

  // Pass 4: Merge manual / CSV / CRA contribution entries
  const manualByTypeAndYear = new Map();
  for (const rawEntry of manualEntries || []) {
    const regType = normalizeRegisteredType(rawEntry?.accountType);
    const taxYear = Number(rawEntry?.taxYear);
    if (!regType || !Number.isFinite(taxYear)) continue;

    const amount = convertCurrency(
      Math.max(0, Number(rawEntry.amount || 0)),
      rawEntry.currency || 'CAD',
      currency,
      rate,
    );
    const withdrawals = convertCurrency(
      Math.max(0, Number(rawEntry.withdrawals || 0)),
      rawEntry.currency || 'CAD',
      currency,
      rate,
    );

    const bucketKey = `${regType}::${taxYear}`;
    if (!manualByTypeAndYear.has(bucketKey)) {
      manualByTypeAndYear.set(bucketKey, {
        regType,
        taxYear,
        entries: [],
      });
    }
    manualByTypeAndYear.get(bucketKey).entries.push({
      id: rawEntry.id ? String(rawEntry.id) : null,
      accountType: regType,
      taxYear,
      amount,
      withdrawals,
      currency,
      rawAmount: Number(rawEntry.amount || 0),
      rawCurrency: rawEntry.currency || 'CAD',
      mode: rawEntry.mode === 'override' ? 'override' : 'additive',
      source: rawEntry.source || 'manual',
      institution: rawEntry.institution || '',
      description: rawEntry.description || '',
    });
  }

  for (const item of manualByTypeAndYear.values()) {
    const { regType, taxYear } = item;
    const craFinal = item.entries.filter(isCraFinalEntry);
    const entriesForBucket = craFinal.length > 0 ? craFinal : item.entries;
    if (!typeGroups.has(regType)) {
      typeGroups.set(regType, {
        accountType: regType,
        accountsMap: new Map(),
        yearMap: {},
        totalContributions: 0,
        totalWithdrawals: 0,
        totalGrants: 0,
        totalTransfers: 0,
        autoContributions: 0,
        manualContributions: 0,
        manualEntries: [],
        earliestDate: null,
        transactions: [],
      });
    }

    const group = typeGroups.get(regType);
    const yearKey = String(taxYear);
    allYearsSet.add(yearKey);
    if (!group.yearMap[yearKey]) {
      group.yearMap[yearKey] = makeEmptyYearBucket(yearKey);
    }

    const bucket = group.yearMap[yearKey];
    const autoContrib = Number(bucket.autoContributions || 0);
    const autoWd = Number(bucket.autoWithdrawals || 0);

    const overrideEntries = entriesForBucket.filter((e) => e.mode === 'override');
    const additiveEntries = entriesForBucket.filter((e) => e.mode !== 'override');

    let nextContrib = autoContrib;
    let nextWd = autoWd;
    let manualContribSum = 0;
    let sourceMode = bucket.sourceMode || 'auto';

    if (overrideEntries.length > 0) {
      const overrideContrib = overrideEntries.reduce((s, e) => s + e.amount, 0);
      const overrideWd = overrideEntries.reduce((s, e) => s + e.withdrawals, 0);
      nextContrib = overrideContrib;
      if (overrideWd > 0) nextWd = overrideWd;
      manualContribSum = overrideContrib;
      sourceMode =
        autoContrib > 0 && Math.abs(overrideContrib - autoContrib) <= 1.0
          ? 'verified'
          : craFinal.length > 0
            ? 'cra'
            : 'override';
    }

    if (additiveEntries.length > 0) {
      const addContrib = additiveEntries.reduce((s, e) => s + e.amount, 0);
      const addWd = additiveEntries.reduce((s, e) => s + e.withdrawals, 0);
      nextContrib += addContrib;
      nextWd += addWd;
      manualContribSum += addContrib;
      if (overrideEntries.length === 0) {
        const hasCra = additiveEntries.some(
          (e) => e.source === 'cra_pdf' || e.source === 'cra_text',
        );
        sourceMode = autoContrib > 0 ? 'combined' : hasCra ? 'cra' : 'manual';
      }
    }

    bucket.contributions = nextContrib;
    bucket.withdrawals = nextWd;
    bucket.manualContributions = manualContribSum;
    bucket.sourceMode = sourceMode;
    bucket.manualEntries = entriesForBucket;
    // In a year the CRA gives the total, a broker's receipts still say which account the money
    // went into: counted there (pass 5), while the year's total stays the CRA's
    bucket.receiptEntries =
      craFinal.length > 0
        ? item.entries.filter((e) => e.mode !== 'override' && !isCraFinalEntry(e))
        : [];
    group.manualEntries.push(...entriesForBucket);
  }

  // Pass 5: an entry naming a broker of one of the accounts (a group plan's receipt) counts
  // in that account too, so it shows there and not as an adjustment. A CRA total stays apart.
  for (const group of typeGroups.values()) {
    const accountsOfGroup = [...group.accountsMap.values()];
    for (const bucket of Object.values(group.yearMap)) {
      bucket.assignedManual = 0;
      for (const entry of [...(bucket.manualEntries || []), ...(bucket.receiptEntries || [])]) {
        if (entry.mode === 'override' || isCraFinalEntry(entry)) continue;
        const acctEntry = accountForEntry(entry, accountsOfGroup);
        if (!acctEntry) continue;
        entry.accountId = acctEntry.accountId;
        acctEntry.yearMap[bucket.year] ||= makeEmptyYearBucket(bucket.year);
        acctEntry.yearMap[bucket.year].contributions += entry.amount;
        acctEntry.yearMap[bucket.year].withdrawals += entry.withdrawals;
        acctEntry.totalContributions += entry.amount;
        acctEntry.totalWithdrawals += entry.withdrawals;
        bucket.assignedManual += entry.amount;
      }
    }
  }

  // Recompute group totals & grand totals across all year buckets
  const recomputedTotalsYearMap = {};
  grandContributions = 0;
  grandWithdrawals = 0;
  grandGrants = 0;
  grandTransfers = 0;

  for (const group of typeGroups.values()) {
    let gContrib = 0;
    let gWd = 0;
    let gGrants = 0;
    let gTransfers = 0;
    let gManual = 0;

    for (const yrBucket of Object.values(group.yearMap)) {
      gContrib += yrBucket.contributions;
      gWd += yrBucket.withdrawals;
      gGrants += yrBucket.grants;
      gTransfers += yrBucket.transfers;
      gManual += yrBucket.manualContributions || 0;

      if (!recomputedTotalsYearMap[yrBucket.year]) {
        recomputedTotalsYearMap[yrBucket.year] = makeEmptyYearBucket(yrBucket.year);
      }
      recomputedTotalsYearMap[yrBucket.year].contributions += yrBucket.contributions;
      recomputedTotalsYearMap[yrBucket.year].withdrawals += yrBucket.withdrawals;
      recomputedTotalsYearMap[yrBucket.year].grants += yrBucket.grants;
      recomputedTotalsYearMap[yrBucket.year].transfers += yrBucket.transfers;
    }

    group.totalContributions = gContrib;
    group.totalWithdrawals = gWd;
    group.totalGrants = gGrants;
    group.totalTransfers = gTransfers;
    group.manualContributions = gManual;
    grandContributions += gContrib;
    grandWithdrawals += gWd;
    grandGrants += gGrants;
    grandTransfers += gTransfers;
  }

  const byAccountId = {};
  const byType = [];

  for (const regType of REGISTERED_ACCOUNT_TYPES) {
    const group = typeGroups.get(regType);
    if (!group) continue;

    const { byYear, byYearMap } = finalizeYearMap(group.yearMap);
    const accountsList = Array.from(group.accountsMap.values())
      .map((acctEntry) => {
        const finalizedAcct = finalizeYearMap(acctEntry.yearMap);
        const obj = {
          accountId: acctEntry.accountId,
          accountName: acctEntry.accountName,
          brokerageName: acctEntry.brokerageName,
          accountType: acctEntry.accountType,
          totalContributions: acctEntry.totalContributions,
          totalWithdrawals: acctEntry.totalWithdrawals,
          netContributions: acctEntry.totalContributions - acctEntry.totalWithdrawals,
          totalGrants: acctEntry.totalGrants,
          totalTransfers: acctEntry.totalTransfers,
          earliestDate: acctEntry.earliestDate,
          byYear: finalizedAcct.byYear,
          byYearMap: finalizedAcct.byYearMap,
        };
        byAccountId[acctEntry.accountId] = obj;
        return obj;
      })
      .sort((a, b) => b.totalContributions - a.totalContributions);

    group.transactions.sort((a, b) =>
      String(b.transactionDate).localeCompare(String(a.transactionDate)),
    );

    byType.push({
      accountType: regType,
      accountCount: accountsList.length,
      totalContributions: group.totalContributions,
      totalWithdrawals: group.totalWithdrawals,
      netContributions: group.totalContributions - group.totalWithdrawals,
      totalGrants: group.totalGrants,
      totalTransfers: group.totalTransfers,
      autoContributions: group.autoContributions,
      manualContributions: group.manualContributions,
      manualEntries: group.manualEntries,
      earliestDate: group.earliestDate,
      byYear,
      byYearMap,
      accounts: accountsList,
      transactions: group.transactions,
    });
  }

  const cashflowTransactions = byType
    .flatMap((g) => g.transactions)
    .sort((a, b) => String(b.transactionDate).localeCompare(String(a.transactionDate)));

  const years = Array.from(allYearsSet).sort((a, b) => Number(b) - Number(a));
  const finalizedTotals = finalizeYearMap(recomputedTotalsYearMap);

  return {
    currency,
    byType,
    byAccountId,
    years,
    cashflowTransactions,
    totals: {
      totalContributions: grandContributions,
      totalWithdrawals: grandWithdrawals,
      netContributions: grandContributions - grandWithdrawals,
      totalGrants: grandGrants,
      totalTransfers: grandTransfers,
      earliestDate: overallEarliestDate,
      byYearMap: finalizedTotals.byYearMap,
    },
  };
}

/**
 * The part of buildRegisteredContributions' result that went into one brokerage. Taken from the
 * finished result, because a transfer between two brokerages is only recognised when both sides
 * are known. CRA and manual entries are not tied to a brokerage, so they are left out.
 */
// Names a document gives that are not a broker
const NOT_A_BROKER = /^(cra\b|canada revenue|manual|rrsp receipt|pension plan|other|unknown)/i;

const sameBroker = (a, b) =>
  String(a || '')
    .trim()
    .toLowerCase() ===
  String(b || '')
    .trim()
    .toLowerCase();

/**
 * The brokers named by saved contribution entries (a group plan's tax receipts, such as
 * Manulife's), whether or not an account of theirs is synced: each once, as first written.
 */
export function contributionBrokerages(entries = []) {
  const names = new Map();
  for (const entry of entries || []) {
    if (isCraFinalEntry(entry)) continue;
    const name = String(entry?.institution || '').trim();
    if (!name || NOT_A_BROKER.test(name)) continue;
    const key = name.toLowerCase();
    if (!names.has(key)) names.set(key, name);
  }
  return [...names.values()];
}

/**
 * One brokerage's part of the contributions: its accounts, and the saved entries that name it
 * (`entries`, its tax receipts), each in the year it counts for.
 */
export function scopeContributionsToBrokerage(contributions, brokerageName, entries = []) {
  const total = (items) => {
    const yearMap = {};
    const sums = { totalContributions: 0, totalWithdrawals: 0, totalGrants: 0, totalTransfers: 0 };
    for (const item of items) {
      for (const key of Object.keys(sums)) sums[key] += item[key];
      for (const [year, bucket] of Object.entries(item.byYearMap)) {
        yearMap[year] ||= makeEmptyYearBucket(year);
        for (const key of ['contributions', 'withdrawals', 'grants', 'transfers']) {
          yearMap[year][key] += bucket[key];
        }
      }
    }
    return {
      ...sums,
      netContributions: sums.totalContributions - sums.totalWithdrawals,
      ...finalizeYearMap(yearMap),
    };
  };

  // Its receipts, as one part per type, beside its accounts
  const fromEntries = new Map();
  const accountsOf = (type) =>
    (contributions.byType.find((g) => g.accountType === type)?.accounts || []).filter(
      (acct) => acct.brokerageName === brokerageName,
    );
  for (const entry of entries || []) {
    if (isCraFinalEntry(entry) || !sameBroker(entry.institution, brokerageName)) continue;
    // One counted in an account of the broker is in that account's figures already
    if (accountForEntry(entry, accountsOf(normalizeRegisteredType(entry.accountType)))) continue;
    const regType = normalizeRegisteredType(entry.accountType);
    const year = String(Number(entry.taxYear));
    if (!regType || year === 'NaN') continue;
    const part = fromEntries.get(regType) || {
      entries: [],
      byYearMap: {},
      totalContributions: 0,
      totalWithdrawals: 0,
      totalGrants: 0,
      totalTransfers: 0,
    };
    const amount = Math.max(0, Number(entry.amount || 0));
    const withdrawals = Math.max(0, Number(entry.withdrawals || 0));
    part.byYearMap[year] ||= makeEmptyYearBucket(year);
    part.byYearMap[year].contributions += amount;
    part.byYearMap[year].withdrawals += withdrawals;
    part.totalContributions += amount;
    part.totalWithdrawals += withdrawals;
    part.entries.push(entry);
    fromEntries.set(regType, part);
  }

  const types = [
    ...new Set([...contributions.byType.map((group) => group.accountType), ...fromEntries.keys()]),
  ];
  const byType = types.flatMap((accountType) => {
    const group = contributions.byType.find((g) => g.accountType === accountType);
    const accounts = (group?.accounts || []).filter((acct) => acct.brokerageName === brokerageName);
    const part = fromEntries.get(accountType);
    if (accounts.length === 0 && !part) return [];
    const parts = part ? [...accounts, part] : accounts;
    return [{ accountType, accounts, manualEntries: part?.entries || [], ...total(parts) }];
  });
  const totals = total(byType);

  return {
    byType,
    totals,
    years: Object.keys(totals.byYearMap).sort((a, b) => Number(b) - Number(a)),
    cashflowTransactions: contributions.cashflowTransactions.filter(
      (tx) => tx.brokerageName === brokerageName,
    ),
  };
}

/**
 * RRSP and RPP contributions are proved by a tax receipt or a CRA document, uploaded as a PDF.
 * One typed in, pasted or read from a screenshot still counts toward the room, but is not
 * verified until such a receipt replaces it (replacedByReceipt).
 */
export function isVerifiedEntry(entry) {
  return entry?.source === 'cra_pdf';
}

/** Whether an entry is one the member is asked to verify: RRSP and RPP ones. */
export function needsReceipt(entry) {
  return entry?.accountType === 'RRSP' || entry?.accountType === 'RPP';
}

/** The period an RRSP entry names: 'first60' (First 60 days of …), 'rest' (Mar–Dec …) or ''. */
export function entryPeriod(entry) {
  const text = String(entry?.description || '');
  if (/first\s+60\s+days/i.test(text)) return 'first60';
  if (/\bmar(?:ch)?\b.{0,6}\bdec/i.test(text) || /remainder\s+of/i.test(text)) return 'rest';
  return '';
}

const isSpousalEntry = (entry) => /\bspousal\b/i.test(String(entry?.description || ''));

/**
 * The saved entries a new RRSP receipt replaces: the unverified ones of the same tax year and
 * kind (own or spousal) for its period. One without a period is taken as March to December,
 * which is what is typed in before the year's receipt comes.
 */
export function replacedByReceipt(receipt, saved = []) {
  if (!isVerifiedEntry(receipt) || receipt.accountType !== 'RRSP') return [];
  const period = entryPeriod(receipt);
  return saved.filter((entry) => {
    if (entry.accountType !== 'RRSP' || isVerifiedEntry(entry) || isCraFinalEntry(entry))
      return false;
    if (Number(entry.taxYear) !== Number(receipt.taxYear)) return false;
    if (isSpousalEntry(entry) !== isSpousalEntry(receipt)) return false;
    const own = entryPeriod(entry) || 'rest';
    return !period || own === period;
  });
}
