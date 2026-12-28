import { getContributionYear, normalizeRegisteredType } from './contributions';

export const DOCUMENT_TYPE_LABELS = {
  CRA_TFSA_SUMMARY: 'CRA TFSA Transaction Summary',
  CRA_RRSP_RECEIPTS: 'CRA RRSP Contribution Receipts',
  CRA_NOA: 'CRA Notice of Assessment',
  CRA_FHSA_SUMMARY: 'CRA FHSA / T4FHSA Statement',
  BROKERAGE_RECEIPT: 'Brokerage Contribution Receipt',
  RPP_STATEMENT: 'Pension plan (RPP) contributions',
  RRSP_BOX_RECEIPT: 'RRSP tax receipt',
  CRA_GENERIC: 'CRA / Tax Document',
};

const IGNORED_LINE_RE =
  /\b(contribution\s+room|deduction\s+limit|available\s+room|unused\s+(?:rrsp|prpp|fhsa|tfsa)|excess\s+(?:amount|contribution)|dollar\s+limit|maximum\s+(?:limit|deduction)|carry\s*forward|net\s+income|total\s+income|taxable\s+income|refund|balance\s+owing|assessed\s+tax|federal\s+tax|provincial\s+tax|page\s+\d+\s+of\s+\d+|lifetime\s+(?:fhsa|tfsa)\s+limit|home\s+buyers['’]?\s+plan\s+repayment|lifelong\s+learning\s+plan)\b/i;

const KNOWN_INSTITUTIONS = [
  'Wealthsimple',
  'Questrade',
  'TD Direct',
  'TD Canada Trust',
  'RBC Direct',
  'RBC',
  'BMO InvestorLine',
  'BMO',
  'Scotia iTRADE',
  'Scotiabank',
  'CIBC Investor',
  'CIBC',
  'National Bank',
  'Desjardins',
  'Manulife',
  'Sun Life',
  'Canada Life',
  'Fidelity',
  'Tangerine',
  'EQ Bank',
  'CI Direct',
];

const MONTH_MAP = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

/**
 * Redacts Canadian 9-digit SIN patterns (e.g. 123-456-789 or 123 456 789)
 * before storing or rendering any document text preview.
 */
export function redactSensitiveText(text) {
  return String(text || '').replace(/\b\d{3}[-\s]\d{3}[-\s]\d{3}\b/g, '***-***-***');
}

export function detectCraDocumentType(text) {
  const src = String(text || '');
  if (!src.trim()) return 'CRA_GENERIC';

  // The standard RRSP receipt (Manulife, Sun Life, Canada Life, the banks): box A paid in the
  // tax year, box B paid within 60 days after it
  if (/\bpaid\s+in\s+(?:the\s+)?taxation\s+year\b/i.test(src) && RECEIPT_BOXES_RE.test(src)) {
    return 'RRSP_BOX_RECEIPT';
  }

  if (
    /\bnotice\s+of\s+(?:re)?assessment\b/i.test(src) ||
    (/\brrsp(?:\/prpp)?\s+deduction\s+limit\b/i.test(src) &&
      (/\bdeducted\b/i.test(src) || /\blimit\s+for\s+(?:19|20)\d{2}\b/i.test(src))) ||
    (/\b20800\b/.test(src) && /\brrsp\b/i.test(src))
  ) {
    return 'CRA_NOA';
  }

  if (
    /\btfsa\s+(?:transaction\s+)?summary\b/i.test(src) ||
    (/\btax[-\s]?free\s+savings\s+account\b/i.test(src) && /\bcontribution/i.test(src)) ||
    /\btfsa\s+annual\s+summary\b/i.test(src)
  ) {
    return 'CRA_TFSA_SUMMARY';
  }

  if (
    /\bt4fhsa\b/i.test(src) ||
    /\bfirst\s+home\s+savings\s+account\b/i.test(src) ||
    /\bfhsa\s+(?:summary|statement|transaction|contribution)/i.test(src)
  ) {
    return 'CRA_FHSA_SUMMARY';
  }

  // An employer pension plan's statement, with no RRSP on it
  if (
    (/\bregistered\s+pension\s+plan\b/i.test(src) ||
      /\bRPP\b/.test(src) ||
      /\bpension\s+plan\b/i.test(src)) &&
    !/\b(?:rrsp|retirement\s+savings\s+plan)\b/i.test(src)
  ) {
    return 'RPP_STATEMENT';
  }

  if (
    /\brrsp\s+contribution\s+receipt/i.test(src) ||
    /\bfirst\s+60\s+days\b/i.test(src) ||
    (/\bregistered\s+retirement\s+savings\s+plan\b/i.test(src) &&
      /\b(receipt|contribution|schedule\s+7)\b/i.test(src))
  ) {
    return 'CRA_RRSP_RECEIPTS';
  }

  if (
    /\b(?:contribution\s+receipt|official\s+tax\s+receipt)\b/i.test(src) ||
    KNOWN_INSTITUTIONS.some((inst) => src.toLowerCase().includes(inst.toLowerCase()))
  ) {
    return 'BROKERAGE_RECEIPT';
  }

  return 'CRA_GENERIC';
}

function detectInstitution(text) {
  const src = String(text || '');
  for (const inst of KNOWN_INSTITUTIONS) {
    if (src.toLowerCase().includes(inst.toLowerCase())) {
      return inst;
    }
  }
  return '';
}

function extractMoneyNumbers(line) {
  const results = [];
  const pattern =
    /(?:CAD|CA\$|C\$|US\$|\$)\s*([\d,]+(?:\.\d{1,2})?)|\b(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?)\b|\b(\d+\.\d{2})\b/g;
  let match;
  while ((match = pattern.exec(line)) !== null) {
    const raw = (match[1] || match[2] || match[3] || '').replace(/,/g, '');
    const num = Number.parseFloat(raw);
    if (Number.isFinite(num)) {
      results.push(num);
    }
  }
  return results;
}

function extractTabularAmountsAfterYear(line, yearStr) {
  const idx = line.indexOf(yearStr);
  const tail = idx >= 0 ? line.slice(idx + yearStr.length) : line;
  const strict = extractMoneyNumbers(tail);
  if (strict.length > 0) return strict;

  // Fallback for whitespace/pipe-separated integers after the leading year (e.g. "2024 | 7000 | 0")
  const tokens = tail.split(/[\s|]+/).filter(Boolean);
  const nums = [];
  for (const tok of tokens) {
    if (/^\$?[\d,]+(?:\.\d{1,2})?$/.test(tok)) {
      const n = Number.parseFloat(tok.replace(/[$,]/g, ''));
      if (Number.isFinite(n)) nums.push(n);
    }
  }
  return nums;
}

function parseIsoOrMonthDate(line) {
  const isoMatch = line.match(/\b((?:19|20)\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = String(isoMatch[2]).padStart(2, '0');
    const d = String(isoMatch[3]).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const textDateMatch = line.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+((?:19|20)\d{2})\b/i,
  );
  if (textDateMatch) {
    const monthNum = MONTH_MAP[textDateMatch[1].toLowerCase()];
    const dayNum = String(textDateMatch[2]).padStart(2, '0');
    if (monthNum) {
      return `${textDateMatch[3]}-${monthNum}-${dayNum}`;
    }
  }

  return null;
}

function normalizeTextLines(rawText) {
  return redactSensitiveText(rawText)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function parseTfsaSummary(lines, defaultInstitution, sourceKind) {
  const annualSummaryByYear = new Map();
  const detailByYear = new Map();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (IGNORED_LINE_RE.test(line)) continue;
    if (/^\s*total\b/i.test(line) && !/\b(?:19|20)\d{2}\b/.test(line)) continue;

    // Sentence form: "Total contributions made in 2024: $7,000.00" or "2024 TFSA contributions ... $7,000.00"
    const sentenceMatch = line.match(
      /\b(?:total\s+)?contributions?(?:\s+made)?\s+(?:in|for)\s+((?:19|20)\d{2})\b/i,
    );
    if (sentenceMatch) {
      const yr = Number(sentenceMatch[1]);
      let nums = extractMoneyNumbers(line);
      if (nums.length === 0 && i + 1 < lines.length && !IGNORED_LINE_RE.test(lines[i + 1])) {
        nums = extractMoneyNumbers(lines[i + 1]);
      }
      if (nums.length > 0 && yr >= 2009 && yr <= 2100) {
        const existing = annualSummaryByYear.get(yr) || { contributions: 0, withdrawals: 0 };
        existing.contributions = nums[0];
        annualSummaryByYear.set(yr, existing);
        continue;
      }
    }

    const wdSentenceMatch = line.match(
      /\b(?:total\s+)?withdrawals?(?:\s+made)?\s+(?:in|for)\s+((?:19|20)\d{2})\b/i,
    );
    if (wdSentenceMatch) {
      const yr = Number(wdSentenceMatch[1]);
      const nums = extractMoneyNumbers(line);
      if (nums.length > 0 && yr >= 2009 && yr <= 2100) {
        const existing = annualSummaryByYear.get(yr) || { contributions: 0, withdrawals: 0 };
        existing.withdrawals = nums[0];
        annualSummaryByYear.set(yr, existing);
        continue;
      }
    }

    // Dated or year transaction detail row (e.g. "2024 | WEALTHSIMPLE | Contribution | $7,000.00")
    const dateStr = parseIsoOrMonthDate(line);
    const txYearMatch = dateStr ? [dateStr.slice(0, 4)] : line.match(/^\s*((?:20\d{2}))\b/);

    if (txYearMatch && /\b(contribution|deposit|withdrawal|redemption)\b/i.test(line)) {
      const yr = Number(txYearMatch[1]);
      if (yr < 2009 || yr > 2100) continue;
      const nums = dateStr
        ? extractMoneyNumbers(line.replace(dateStr, ''))
        : extractTabularAmountsAfterYear(line, String(yr));
      if (nums.length === 0) continue;
      const amt = nums[0];
      const bucket = detailByYear.get(yr) || {
        contributions: 0,
        withdrawals: 0,
        institution: detectInstitution(line) || defaultInstitution,
      };
      if (/\b(withdrawal|redemption)\b/i.test(line)) {
        bucket.withdrawals += amt;
      } else {
        bucket.contributions += amt;
      }
      if (!bucket.institution) {
        bucket.institution = detectInstitution(line);
      }
      detailByYear.set(yr, bucket);
      continue;
    }

    // Tabular annual summary line starting with year: "2024   $7,000.00   $0.00"
    const yearLeadMatch = line.match(/^\s*(20\d{2})\b(.*)$/);
    if (yearLeadMatch) {
      const yr = Number(yearLeadMatch[1]);
      if (yr < 2009 || yr > 2100) continue;
      const nums = extractTabularAmountsAfterYear(line, yearLeadMatch[1]);
      if (nums.length >= 1 && (nums.length >= 2 || /\$/i.test(line) || /\d\.\d{2}/.test(line))) {
        annualSummaryByYear.set(yr, {
          contributions: nums[0] || 0,
          withdrawals: nums[1] || 0,
        });
      }
    }
  }

  const allYears = new Set([...annualSummaryByYear.keys(), ...detailByYear.keys()]);
  const rows = [];
  for (const yr of Array.from(allYears).sort((a, b) => b - a)) {
    const summary = annualSummaryByYear.get(yr);
    const detail = detailByYear.get(yr);
    const useSummary = Boolean(summary);
    const amount = useSummary ? summary.contributions : detail?.contributions || 0;
    const withdrawals = useSummary ? summary.withdrawals : detail?.withdrawals || 0;

    if (amount <= 0 && withdrawals <= 0) continue;
    rows.push({
      accountType: 'TFSA',
      taxYear: yr,
      amount: Number(amount.toFixed(2)),
      withdrawals: Number(withdrawals.toFixed(2)),
      currency: 'CAD',
      institution: detail?.institution || defaultInstitution || 'CRA My Account',
      description: 'CRA TFSA Summary',
      source: sourceKind,
      confidence: useSummary ? 'high' : 'medium',
    });
  }

  return rows;
}

function extractNoaAmount(line) {
  let cleaned = String(line || '')
    .replace(/\bline\s*\d{4,5}\b/gi, '')
    .replace(/^\s*(?:20800|20805|15000|23600|26000)\b\s*/i, '')
    .replace(/\b(?:for|in|of|year)\s+(?:19|20)\d{2}\b/gi, '')
    .trim();

  const strict = extractMoneyNumbers(cleaned);
  if (strict.length > 0) return strict;

  const trailingMatch = cleaned.match(/(?:\(\s*|-\s*|\$\s*)?(\d[\d,]*(?:\.\d{1,2})?)\s*\)?$/);
  if (trailingMatch) {
    const val = Number.parseFloat(trailingMatch[1].replace(/,/g, ''));
    if (Number.isFinite(val)) return [val];
  }
  return [];
}

/**
 * Reads the TFSA and FHSA room that the CRA states for a year, such as
 * "Your FHSA participation room for 2026 8,000" or
 * "TFSA contribution room on January 1, 2026: $14,500.00".
 * Year-end and unused amounts are not the room for a year, so they are left out.
 */
function parseStatedRoom(lines) {
  const found = new Map();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(
      /\b(?:(?:19|20)\d{2}\s+)?(tfsa|fhsa)\s+(?:contribution|participation)\s+room\b(.*)$/i,
    );
    if (!match || /\b(?:unused|end\s+of|minus|december)\b/i.test(line)) continue;
    const year = line.match(/\b((?:19|20)\d{2})\b/)?.[1];
    if (!year) continue;

    const rest = match[2]
      .replace(/\bjanuary\s+1(?:st)?\b,?/i, '')
      .replace(new RegExp(`\\b${year}\\b`), '');
    let nums = extractNoaAmount(rest);
    if (nums.length === 0 && /^[\s$CADcad,\d.]+$/.test(lines[i + 1] || '')) {
      nums = extractNoaAmount(lines[i + 1]);
    }
    if (nums.length === 0) continue;
    const accountType = match[1].toUpperCase();
    found.set(`${accountType}::${year}`, {
      accountType,
      year: Number(year),
      amount: Number(nums[nums.length - 1].toFixed(2)),
    });
  }
  return Array.from(found.values());
}

function parseNoaDocument(lines, fullText, defaultInstitution, sourceKind) {
  const warnings = [];
  const rows = [];

  let assessedYear = null;
  const explicitYearMatch =
    fullText.match(/\btax\s+year[:\s]+((?:19|20)\d{2})\b/i) ||
    fullText.match(/\b((?:19|20)\d{2})\s+notice\s+of\s+(?:re)?assessment\b/i) ||
    fullText.match(/\bfor\s+the\s+((?:19|20)\d{2})\s+tax\s+year\b/i) ||
    fullText.match(/\bassessed\s+your\s+((?:19|20)\d{2})\s+(?:income\s+tax|return|t1)\b/i) ||
    fullText.match(
      /\ballowable\s+rrsp(?:\/prpp)?\s+contributions\s+deducted\s+for\s+((?:19|20)\d{2})\b/i,
    ) ||
    fullText.match(/\bfhsa\s+contributions\s+made\s+in\s+((?:19|20)\d{2})\b/i);

  if (explicitYearMatch) {
    assessedYear = Number(explicitYearMatch[1]);
  } else {
    const limitYearMatch =
      fullText.match(/\b((?:19|20)\d{2})\s+rrsp(?:\/prpp)?\s+deduction\s+limit\b/i) ||
      fullText.match(
        /\brrsp(?:\/prpp)?\s+deduction\s+limit\s+(?:statement\s+)?for\s+((?:19|20)\d{2})\b/i,
      );
    if (limitYearMatch) {
      assessedYear = Number(limitYearMatch[1]) - 1;
    }
  }

  let rrspPriority1 = null;
  let rrspPriority2 = null;
  let fhsaDeducted = null;
  let unusedRrspAmount = null;
  const rrspAvailableByYear = new Map();
  const rrspRoomByYear = new Map();

  const isPureAmountLine = (s) => /^[\s$CADcad\-(),\d.]+$/.test(String(s || '').trim());

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Priority 1: "Your available RRSP contribution room for 2026   34,792"
    const availMatch = line.match(
      /\bavailable\s+(?:rrsp(?:\/prpp)?\s+)?contribution\s+room\s+(?:for\s+)?((?:19|20)\d{2})\b/i,
    );
    if (availMatch) {
      const limitYr = Number(availMatch[1]);
      let nums = extractNoaAmount(line);
      if (nums.length === 0 && i + 1 < lines.length && isPureAmountLine(lines[i + 1])) {
        nums = extractNoaAmount(lines[i + 1]);
      }
      if (nums.length > 0 && nums[nums.length - 1] >= 0) {
        rrspAvailableByYear.set(limitYr, Number(nums[nums.length - 1].toFixed(2)));
      }
    }

    // Priority 2: "Equals: RRSP deduction limit for 2026   34,792"
    const limitLineMatch =
      line.match(/\b((?:19|20)\d{2})\s+rrsp(?:\/prpp)?\s+deduction\s+limit\b/i) ||
      line.match(/\brrsp(?:\/prpp)?\s+deduction\s+limit\s+(?:for\s+)?((?:19|20)\d{2})\b/i);
    if (limitLineMatch && !/\bstatement\b/i.test(line)) {
      const limitYr = Number(limitLineMatch[1]);
      let nums = extractNoaAmount(line);
      if (nums.length === 0 && i + 1 < lines.length && isPureAmountLine(lines[i + 1])) {
        nums = extractNoaAmount(lines[i + 1]);
      }
      if (nums.length > 0 && nums[nums.length - 1] >= 0) {
        rrspRoomByYear.set(limitYr, Number(nums[nums.length - 1].toFixed(2)));
      }
    }

    // Check unused RRSP carryforward note before IGNORED_LINE_RE skips unused lines
    if (
      unusedRrspAmount === null &&
      /\bunused\s+rrsp(?:\/prpp)?\s+contributions.*available\s+to\s+deduct\b/i.test(line)
    ) {
      let nums = extractNoaAmount(line);
      if (nums.length === 0 && i + 1 < lines.length) {
        nums = extractNoaAmount(lines[i + 1]);
      }
      if (nums.length > 0 && nums[nums.length - 1] > 0) {
        unusedRrspAmount = nums[nums.length - 1];
      }
    }

    if (IGNORED_LINE_RE.test(line)) continue;

    // Priority 1: "Minus: Allowable RRSP contributions deducted for 2024"
    if (
      rrspPriority1 === null &&
      /\b(?:minus[:\s]*)?allowable\s+rrsp(?:\/prpp)?\s+(?:contributions\s+)?deducted\b/i.test(line)
    ) {
      let nums = extractNoaAmount(line);
      if (nums.length === 0 && i + 1 < lines.length && !IGNORED_LINE_RE.test(lines[i + 1])) {
        nums = extractNoaAmount(lines[i + 1]);
      }
      if (nums.length > 0) {
        rrspPriority1 = nums[nums.length - 1];
      }
    }

    // Priority 2: "20800 RRSP deduction" or "RRSP/PRPP deduction claimed"
    if (
      rrspPriority2 === null &&
      !/\b(?:deduction\s+limit|unused|available|carry)\b/i.test(line) &&
      (/\b20800\b.*\brrsp\b/i.test(line) ||
        /\brrsp(?:\/prpp)?\s+(?:contributions\s+deducted|deduction(?:\s+claimed)?)\b/i.test(line))
    ) {
      let nums = extractNoaAmount(line);
      if (nums.length === 0 && i + 1 < lines.length && !IGNORED_LINE_RE.test(lines[i + 1])) {
        nums = extractNoaAmount(lines[i + 1]);
      }
      if (nums.length > 0) {
        rrspPriority2 = nums[nums.length - 1];
      }
    }

    // FHSA contributions / Box 20805 deduction
    if (
      fhsaDeducted === null &&
      !/\b(?:participation\s+room|unused|available|limit|carry)\b/i.test(line) &&
      (/\b20805\b.*\bfhsa\b/i.test(line) ||
        /\b(?:minus[:\s]*)?(?:total\s+|allowable\s+)?fhsa\s+(?:contributions(?:\s+made|\s+deducted)?|deduction)\b/i.test(
          line,
        ))
    ) {
      let nums = extractNoaAmount(line);
      if (nums.length === 0 && i + 1 < lines.length && !IGNORED_LINE_RE.test(lines[i + 1])) {
        nums = extractNoaAmount(lines[i + 1]);
      }
      if (nums.length > 0) {
        fhsaDeducted = nums[nums.length - 1];
      }
    }
  }

  const rrspDeducted = rrspPriority1 !== null ? rrspPriority1 : rrspPriority2;
  const targetYear = assessedYear || new Date().getUTCFullYear() - 1;

  if (rrspDeducted !== null && rrspDeducted > 0) {
    rows.push({
      accountType: 'RRSP',
      taxYear: targetYear,
      amount: Number(rrspDeducted.toFixed(2)),
      withdrawals: 0,
      currency: 'CAD',
      institution: defaultInstitution || 'CRA Notice of Assessment',
      description: `CRA ${targetYear} NOA RRSP contributions deducted`,
      source: sourceKind,
      confidence: assessedYear ? 'high' : 'medium',
    });
    warnings.push(
      `Notice of Assessment shows RRSP contributions deducted for ${targetYear}. The app's total for that year is checked against it.`,
    );
  }

  if (unusedRrspAmount !== null && unusedRrspAmount > 0) {
    const formattedUnused = unusedRrspAmount.toLocaleString('en-CA', {
      minimumFractionDigits: unusedRrspAmount % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    });
    warnings.push(
      `Your NOA also lists $${formattedUnused} in unused RRSP contributions available to deduct. If part of that was contributed in ${targetYear}, add it to the RRSP amount below.`,
    );
  }

  if (fhsaDeducted !== null && fhsaDeducted > 0 && targetYear >= 2023) {
    rows.push({
      accountType: 'FHSA',
      taxYear: targetYear,
      amount: Number(fhsaDeducted.toFixed(2)),
      withdrawals: 0,
      currency: 'CAD',
      institution: defaultInstitution || 'CRA Notice of Assessment',
      description: `CRA ${targetYear} NOA FHSA contributions`,
      source: sourceKind,
      confidence: assessedYear ? 'high' : 'medium',
    });
  }

  warnings.push(
    'CRA Notices of Assessment cover RRSP and FHSA figures only. Your TFSA room is on CRA My Account: copy that line into Paste CRA text. For TFSA contribution history, upload your CRA TFSA Transaction Summary PDF.',
  );

  const mergedRoomByYear = new Map(rrspRoomByYear);
  for (const [yr, amt] of rrspAvailableByYear.entries()) {
    mergedRoomByYear.set(yr, amt);
  }

  const roomLimits = Array.from(mergedRoomByYear.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([year, amount]) => ({
      accountType: 'RRSP',
      year,
      amount,
    }));

  return { rows, warnings, roomLimits };
}

// A list of contributions by date (a plan's contribution history, such as a group RRSP at
// Manulife or Sun Life): each dated amount is one contribution, the totals are left out
const LISTING_RE =
  /\b(?:contribution|transaction|deposit)s?\s+(?:history|activity|details|summary)\b|\bactivity\s+(?:history|details)\b/i;
const TOTAL_RE = /\b(?:total|year\s+to\s+date|ytd|balance)\b/i;

function parseRrspReceipts(lines, defaultInstitution, sourceKind) {
  const rows = [];
  const listing = lines.some((line) => LISTING_RE.test(line));
  // A page of totals so far ("as of Dec 15, 2026") gives its lines that year
  const asOf = listing ? null : lines.map(parseIsoOrMonthDate).filter(Boolean).sort().at(-1);
  let contextYear = null;
  let contextPeriodLabel = '';
  let contextSpousal = false;
  let contextInstitution = defaultInstitution;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (IGNORED_LINE_RE.test(line)) continue;

    const lineInst = detectInstitution(line);
    if (lineInst) contextInstitution = lineInst;

    if (/\bspous(?:al|e\s+or\s+common-law)\b/i.test(line)) {
      contextSpousal = true;
    } else if (listing && /\brrsp\b/i.test(line) && !parseIsoOrMonthDate(line)) {
      // A heading for the member's own RRSP, after a spousal one
      contextSpousal = false;
    }

    // Check First 60 days of YYYY (maps to taxYear = YYYY - 1)
    const first60Match =
      line.match(/\bfirst\s+60\s+days(?:\s+of)?\s+((?:19|20)\d{2})\b/i) ||
      line.match(
        /\bjan(?:uary)?\.?\s*1,?\s*((?:19|20)\d{2})\s*(?:to|-|–)\s*mar(?:ch)?\.?\s*[123],?\s*(?:19|20)\d{2}\b/i,
      );

    // Check Remainder / March 2 - Dec 31 YYYY (maps to taxYear = YYYY)
    const remainderMatch =
      line.match(
        /\bmar(?:ch)?\.?\s*[234],?\s*((?:19|20)\d{2})\s*(?:to|-|–)\s*dec(?:ember)?\.?\s*31,?\s*(?:19|20)\d{2}\b/i,
      ) || line.match(/\bremainder\s+of\s+((?:19|20)\d{2})\b/i);

    const taxYearKeywordMatch = line.match(
      /\b(?:tax|contribution)\s+year[:\s]+((?:19|20)\d{2})\b/i,
    );
    const dateStr = parseIsoOrMonthDate(line);

    let lineYear = null;
    let periodDesc = '';

    if (first60Match) {
      const calYear = Number(first60Match[1]);
      lineYear = calYear - 1;
      periodDesc = `First 60 days of ${calYear}`;
      contextYear = lineYear;
      contextPeriodLabel = periodDesc;
    } else if (remainderMatch) {
      lineYear = Number(remainderMatch[1]);
      periodDesc = `Mar–Dec ${lineYear}`;
      contextYear = lineYear;
      contextPeriodLabel = periodDesc;
    } else if (taxYearKeywordMatch) {
      lineYear = Number(taxYearKeywordMatch[1]);
      contextYear = lineYear;
    } else if (dateStr) {
      // A date in the first 60 days counts for the year before, and says which receipt it is on
      lineYear = Number(getContributionYear(dateStr, 'RRSP')) || null;
      const calYear = Number(dateStr.slice(0, 4));
      if (listing && lineYear) {
        periodDesc = lineYear < calYear ? `First 60 days of ${calYear}` : `Mar–Dec ${calYear}`;
      }
    }

    const isTotal = TOTAL_RE.test(line);
    if (listing && isTotal) continue;
    const hasContributionKeyword =
      /\b(contributions?|receipt|amount\s+contributed|rrsp|spousal)\b/i.test(line) ||
      Boolean(first60Match || remainderMatch) ||
      Boolean(listing && dateStr);

    if (!hasContributionKeyword && !contextYear) continue;

    let nums = extractMoneyNumbers(dateStr ? line.replace(dateStr, '') : line);
    if (
      nums.length === 0 &&
      (first60Match || remainderMatch || /\bamount\s+contributed\b/i.test(line)) &&
      i + 1 < lines.length &&
      !IGNORED_LINE_RE.test(lines[i + 1])
    ) {
      nums = extractMoneyNumbers(lines[i + 1]);
    }

    const soFar = !lineYear && !contextYear && asOf && !dateStr;
    if (nums.length > 0 && (lineYear || contextYear || soFar) && hasContributionKeyword) {
      const targetYear = lineYear || contextYear || Number(asOf.slice(0, 4));
      if (soFar) periodDesc = `So far in ${asOf.slice(0, 4)}, as of ${asOf}`;
      const amt = nums[nums.length - 1];
      if (amt <= 0) continue;

      // In a list, each row by itself (or by its section heading); on a receipt, by the whole
      const ownSpousal = /\bspous(?:al|e)\b/i.test(line);
      const spousal =
        listing && dateStr
          ? ownSpousal || (contextSpousal && !/\brrsp\b/i.test(line))
          : contextSpousal || ownSpousal;
      const spousalTag = spousal ? 'Spousal RRSP' : 'RRSP';
      const labelParts = [spousalTag];
      if (periodDesc || contextPeriodLabel) labelParts.push(periodDesc || contextPeriodLabel);

      rows.push({
        accountType: 'RRSP',
        taxYear: targetYear,
        amount: Number(amt.toFixed(2)),
        withdrawals: 0,
        currency: 'CAD',
        institution: lineInst || contextInstitution || 'CRA RRSP Receipt',
        description: labelParts.join(' · '),
        source: sourceKind,
        confidence: lineYear ? 'high' : 'medium',
        // A receipt's total, kept over its parts (employee and employer) below
        ...(isTotal && !listing ? { isTotal: true } : {}),
      });

      if (first60Match || remainderMatch) {
        contextPeriodLabel = '';
      }
    }
  }

  // A receipt with a total: the total for its year, not its parts as well, named with the
  // period its parts gave (First 60 days of 2026)
  const totalled = new Set(rows.filter((r) => r.isTotal).map((r) => r.taxYear));
  const named = new Map();
  for (const r of rows) {
    if (r.description.length > (named.get(r.taxYear) || '').length)
      named.set(r.taxYear, r.description);
  }
  return rows
    .filter((r) => r.isTotal || !totalled.has(r.taxYear))
    .map(({ isTotal, ...r }) => (isTotal ? { ...r, description: named.get(r.taxYear) } : r));
}

const MONEY = '\\$?\\s*([\\d,]+(?:\\.\\d{2})?)';
// "A $951.90 B $0.00", on one line or two
const RECEIPT_BOXES_RE = new RegExp(`\\bA\\s*${MONEY}\\s+B\\s*${MONEY}`, 'i');

/**
 * The standard RRSP receipt: box A is what was paid in the tax year (after its first 60 days),
 * box B what was paid within 60 days after it; both count for that tax year. A receipt is often
 * printed two or three times on one page (the federal, Quebec and own copies): read once.
 */
function parseRrspBoxReceipt(text, defaultInstitution, sourceKind) {
  const flat = String(text).replace(/\s+/g, ' ');
  const yearMatch = flat.match(/\bpaid\s+in\s+(?:the\s+)?taxation\s+year\s+((?:19|20)\d{2})\b/i);
  const boxes = flat.match(RECEIPT_BOXES_RE);
  if (!yearMatch || !boxes) return [];
  const taxYear = Number(yearMatch[1]);
  const amount = (raw) => Number(String(raw).replace(/,/g, '')) || 0;
  // A spousal RRSP: said in words, or the receipt's "Name of spouse contributor" box filled in,
  // which puts the spouse's SIN beside the owner's: two SINs for each copy of the receipt (they
  // are blanked out before this is read, so they are counted). A receipt with that box left empty
  // is the owner's own. Either way the receipt says which plan it is (planKnown)
  const saysSpousal = /\bspousal\s+(?:rrsp|plan)\b/i.test(flat);
  const copies = (flat.match(/\bname\s+of\s+spouse\s+contributor\b/gi) || []).length;
  const hasContributorBox = copies > 0;
  const sinCount = (flat.match(/\*{3}-\*{3}-\*{3}|\b\d{3}[-\s]\d{3}[-\s]\d{3}\b/g) || []).length;
  const spousal = saysSpousal || (hasContributorBox && sinCount >= 2 * copies);
  const planKnown = saysSpousal || hasContributorBox;
  const kind = spousal ? 'Spousal RRSP' : 'RRSP';
  const row = (value, period) => ({
    accountType: 'RRSP',
    taxYear,
    amount: Number(value.toFixed(2)),
    withdrawals: 0,
    currency: 'CAD',
    institution: defaultInstitution || 'RRSP receipt',
    description: `${kind} · ${period}`,
    source: sourceKind,
    confidence: 'high',
    ...(planKnown ? { planKnown: true } : {}),
  });
  const rows = [];
  if (amount(boxes[1]) > 0) rows.push(row(amount(boxes[1]), `Mar–Dec ${taxYear}`));
  if (amount(boxes[2]) > 0) rows.push(row(amount(boxes[2]), `First 60 days of ${taxYear + 1}`));
  return rows;
}

const PENSION_RE = /\b(?:RPP|registered\s+pension|pension\s+plan|DCPP|DBPP)\b/i;
const RRSP_RE = /\b(?:RRSP|retirement\s+savings\s+plan|SRSP)\b/i;

/**
 * The lines of a page that shows an RRSP and a pension plan, split: a line naming one belongs
 * to it, and the lines under a heading naming one (with no amount) belong to that heading.
 */
function splitPensionLines(lines) {
  const rrspLines = [];
  const rppLines = [];
  let section = 'rrsp';
  for (const line of lines) {
    const pension = PENSION_RE.test(line);
    const rrsp = RRSP_RE.test(line);
    const hasMoney = extractMoneyNumbers(line).length > 0;
    if (pension && !rrsp) {
      if (!hasMoney) section = 'rpp';
      rppLines.push(line);
    } else if (rrsp && !pension) {
      if (!hasMoney) section = 'rrsp';
      rrspLines.push(line);
    } else if (section === 'rpp' && hasMoney) {
      rppLines.push(line);
    } else {
      rrspLines.push(line);
    }
  }
  return { rrspLines, rppLines };
}

/**
 * An employer pension plan's contributions so far this year: your own (employee, member,
 * required and voluntary), as these are what you deduct; the employer's are left out. One row,
 * the total so far, replacing the one before (mode override). The year is the statement's
 * latest date, else this year.
 */
function parseRppStatement(lines, defaultInstitution, sourceKind, allLines = lines) {
  // The date from anywhere on the page: a combined one puts it above both parts
  const dates = allLines.map(parseIsoOrMonthDate).filter(Boolean).sort();
  const asOf = dates.at(-1) || null;
  const taxYear = asOf ? Number(asOf.slice(0, 4)) : new Date().getFullYear();
  const own = /\b(?:your|employee|member|my|required|voluntary)\b[^$\d]{0,40}contributions?\b/i;
  const employer = /\b(?:employer|company|matching)\b/i;
  const total =
    /\btotal\b[^$\d]{0,30}contributions?\b|\bcontributions?\b[^$\d]{0,30}\b(?:to\s+date|year\s+to\s+date|ytd|so\s+far)\b/i;
  const pick = (test) => {
    const amounts = [];
    for (const line of lines) {
      if (!test(line)) continue;
      const nums = extractMoneyNumbers(line).filter((n) => n > 0);
      if (nums.length) amounts.push(nums.at(-1));
    }
    return amounts;
  };
  const ownAmounts = pick((line) => own.test(line) && !employer.test(line));
  // Required and voluntary on lines of their own add up; one line stating your total is the total
  const ownTotal = pick((line) => own.test(line) && total.test(line) && !employer.test(line));
  const amount = ownTotal.length
    ? ownTotal.at(-1)
    : ownAmounts.length
      ? ownAmounts.reduce((sum, n) => sum + n, 0)
      : pick((line) => total.test(line) && !employer.test(line)).at(-1);
  if (!amount) return [];
  return [
    {
      accountType: 'RPP',
      taxYear,
      amount: Number(amount.toFixed(2)),
      withdrawals: 0,
      currency: 'CAD',
      mode: 'override',
      institution: defaultInstitution || 'Pension plan',
      description: `Your RPP contributions so far${asOf ? `, as of ${asOf}` : ''}`,
      source: sourceKind,
      confidence: 'medium',
    },
  ];
}

function parseFhsaDocument(lines, defaultInstitution, sourceKind) {
  const rows = [];
  let docYear = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const yrMatch = line.match(/\b(202[3-9]|20[3-9]\d)\b/);
    if (/\b(?:tax\s+year|statement|t4fhsa)\b/i.test(line) && yrMatch) {
      docYear = Number(yrMatch[1]);
    }

    if (IGNORED_LINE_RE.test(line)) continue;

    const isBox18 = /\bbox\s*18\b/i.test(line);
    const isFhsaContrib =
      /\bfhsa\s+contributions?\b/i.test(line) ||
      /\bcontributions?\s+to\s+(?:a|an)\s+fhsa\b/i.test(line);

    if (isBox18 || isFhsaContrib) {
      let nums = extractMoneyNumbers(line);
      if (nums.length === 0 && i + 1 < lines.length && !IGNORED_LINE_RE.test(lines[i + 1])) {
        nums = extractMoneyNumbers(lines[i + 1]);
      }
      const yr = yrMatch ? Number(yrMatch[1]) : docYear;
      if (nums.length > 0 && yr && yr >= 2023) {
        rows.push({
          accountType: 'FHSA',
          taxYear: yr,
          amount: Number(nums[nums.length - 1].toFixed(2)),
          withdrawals: 0,
          currency: 'CAD',
          institution: detectInstitution(line) || defaultInstitution || 'CRA FHSA',
          description: isBox18 ? 'T4FHSA Box 18 Contributions' : 'CRA FHSA Summary',
          source: sourceKind,
          confidence: yrMatch ? 'high' : 'medium',
        });
        continue;
      }
    }

    // Tabular year row: "2024  $8,000.00  $0.00"
    const yearLead = line.match(/^\s*(202[3-9]|20[3-9]\d)\b/);
    if (yearLead) {
      const yr = Number(yearLead[1]);
      const nums = extractTabularAmountsAfterYear(line, yearLead[1]);
      if (nums.length >= 1 && (/\$/i.test(line) || /\d\.\d{2}/.test(line) || nums.length >= 2)) {
        rows.push({
          accountType: 'FHSA',
          taxYear: yr,
          amount: Number((nums[0] || 0).toFixed(2)),
          withdrawals: Number((nums[1] || 0).toFixed(2)),
          currency: 'CAD',
          institution: detectInstitution(line) || defaultInstitution || 'CRA FHSA',
          description: 'CRA FHSA Summary',
          source: sourceKind,
          confidence: 'medium',
        });
      }
    }
  }

  return rows;
}

function parseGenericLines(lines, defaultInstitution, sourceKind) {
  const rows = [];
  for (const line of lines) {
    if (IGNORED_LINE_RE.test(line)) continue;
    const typeMatch = line.match(/\b(spousal\s+rrsp|tfsa|fhsa|rrsp|resp)\b/i);
    const yrMatch = line.match(/\b((?:19|20)\d{2})\b/);
    if (!typeMatch || !yrMatch) continue;
    const regType = normalizeRegisteredType(typeMatch[1]);
    if (!regType) continue;
    if (!/\b(contribution|deposit|receipt|box\s*18|deducted)\b/i.test(line)) continue;

    const nums = extractMoneyNumbers(line);
    if (nums.length === 0) continue;
    rows.push({
      accountType: regType,
      taxYear: Number(yrMatch[1]),
      amount: Number(nums[nums.length - 1].toFixed(2)),
      withdrawals: 0,
      currency: 'CAD',
      institution: detectInstitution(line) || defaultInstitution || 'CRA / Tax Document',
      description: `Extracted ${regType} ${yrMatch[1]}`,
      source: sourceKind,
      confidence: 'medium',
    });
  }
  return rows;
}

/**
 * Parses extracted text from a CRA PDF or pasted CRA My Account text into normalized
 * contribution entries ready for reconciliation.
 */
/**
 * True when the CRA itself states the year's total. A slip or receipt covers one
 * brokerage, so it can't be the total. Nor can RRSP deductions when the notice also
 * lists contributions that were not deducted.
 */
function statesCraTotal(row, documentType, text, warnings) {
  if (documentType === 'CRA_NOA') {
    return (
      row.accountType !== 'RRSP' ||
      !warnings.some((w) => w.includes('in unused RRSP contributions'))
    );
  }
  if (!/\bcanada\s+revenue\s+agency\b/i.test(text)) return false;
  if (documentType === 'CRA_TFSA_SUMMARY') {
    return /\btfsa\s+(?:transaction|annual)\s+summary\b/i.test(text);
  }
  return (
    documentType === 'CRA_FHSA_SUMMARY' &&
    !/\bt4fhsa\b/i.test(text) &&
    /\bfhsa\s+(?:summary|statement|transaction)/i.test(text)
  );
}

// A group plan's contribution history, as its app shows it: a heading per plan (RRSP, RPP),
// then "2026 - First 60 days 1,560.86", "2026 - March to December 666.33", "2025 - Total
// 951.90", "2026 - Year-to-date 3,996.45" (read from a screenshot, so dashes and spaces vary)
const HISTORY_ROW_RE =
  /^((?:19|20)\d{2})\s*[-–—:]?\s*(total|first\s*60\s*days|march\s*(?:to|-|–)\s*december|mar\s*(?:to|-|–)\s*dec|year\s*[-–]?\s*to\s*[-–]?\s*date|ytd)\b[^\d$]*\$?\s*([\d,]+\.\d{2})\s*$/i;
const HISTORY_PLAN_RE = /^(spousal\s+rrsp|rrsp|rpp|dpsp|tfsa|pension)\b/i;

function parsePlanHistory(lines, defaultInstitution, sourceKind) {
  const rows = [];
  const warnings = [];
  let plan = null;
  for (const raw of lines) {
    const line = String(raw).trim();
    const heading = line.match(HISTORY_PLAN_RE);
    if (heading && !HISTORY_ROW_RE.test(line)) {
      const name = heading[1].toLowerCase();
      plan = name === 'pension' ? 'rpp' : name.replace(/\s+/g, ' ');
      continue;
    }
    const m = line.match(HISTORY_ROW_RE);
    if (!m || !plan) continue;
    const year = Number(m[1]);
    const kind = m[2].toLowerCase().replace(/\s+/g, ' ');
    const amount = Number(m[3].replace(/,/g, ''));
    if (!(amount > 0)) continue;
    const base = {
      withdrawals: 0,
      currency: 'CAD',
      institution: defaultInstitution || '',
      source: sourceKind,
      confidence: 'medium',
    };
    if (plan === 'rpp') {
      const soFar = /year|ytd/.test(kind);
      rows.push({
        ...base,
        accountType: 'RPP',
        taxYear: year,
        amount,
        mode: 'override',
        // A plan's app gives what went in, the employer's part included
        description: soFar
          ? `RPP contributions so far in ${year}`
          : `RPP contributions in ${year}`,
      });
      continue;
    }
    if (plan !== 'rrsp' && plan !== 'spousal rrsp') continue;
    const label = plan === 'spousal rrsp' ? 'Spousal RRSP' : 'RRSP';
    if (/first/.test(kind)) {
      rows.push({
        ...base,
        accountType: 'RRSP',
        taxYear: year - 1,
        amount,
        description: `${label} · First 60 days of ${year}`,
      });
    } else if (/year|ytd/.test(kind)) {
      rows.push({
        ...base,
        accountType: 'RRSP',
        taxYear: year,
        amount,
        description: `${label} · So far in ${year}`,
      });
    } else {
      // "Total" of a past year: what its receipt for March to December shows
      rows.push({
        ...base,
        accountType: 'RRSP',
        taxYear: year,
        amount,
        description: `${label} · Mar–Dec ${year}`,
      });
      if (/total/.test(kind)) {
        warnings.push(
          `${year} total is taken as March to December ${year}. If it also holds January and February (which count for ${year - 1}), change the amount.`,
        );
      }
    }
  }
  if (rows.some((row) => row.accountType === 'RPP')) {
    warnings.push(
      'RPP: this is what went into the plan, which can be your employer’s. Only what came off your pay is yours to deduct; an employer’s part builds your pension but is not a deduction.',
    );
  }
  return { rows, warnings };
}

export function parseCraDocumentText(rawText, { fileName = '', sourceKind = 'cra_text' } = {}) {
  const redactedText = redactSensitiveText(rawText);
  const lines = normalizeTextLines(redactedText);
  const documentType = detectCraDocumentType(redactedText);
  const documentLabel = DOCUMENT_TYPE_LABELS[documentType] || DOCUMENT_TYPE_LABELS.CRA_GENERIC;
  const defaultInstitution = detectInstitution(`${fileName} ${redactedText}`);

  let rows = [];
  let roomLimits = [];
  const warnings = [];

  const history = parsePlanHistory(lines, defaultInstitution, sourceKind);
  if (history.rows.length > 0) {
    rows = history.rows;
    warnings.push(...history.warnings);
  } else if (documentType === 'RRSP_BOX_RECEIPT') {
    rows = parseRrspBoxReceipt(redactedText, defaultInstitution, sourceKind);
  } else if (documentType === 'CRA_TFSA_SUMMARY') {
    rows = parseTfsaSummary(lines, defaultInstitution, sourceKind);
  } else if (documentType === 'CRA_NOA') {
    const noaResult = parseNoaDocument(lines, redactedText, defaultInstitution, sourceKind);
    rows = noaResult.rows;
    roomLimits = noaResult.roomLimits || [];
    warnings.push(...noaResult.warnings);
  } else if (documentType === 'CRA_FHSA_SUMMARY') {
    rows = parseFhsaDocument(lines, defaultInstitution, sourceKind);
  } else if (documentType === 'RPP_STATEMENT') {
    rows = parseRppStatement(lines, defaultInstitution, sourceKind);
  } else if (documentType === 'CRA_RRSP_RECEIPTS' || documentType === 'BROKERAGE_RECEIPT') {
    // A group plan's page can show its RRSP and its pension plan (RPP) together: each part
    // read on its own, so no RPP amount counts as an RRSP one
    const { rrspLines, rppLines } = splitPensionLines(lines);
    rows = [
      ...parseRrspReceipts(rrspLines, defaultInstitution, sourceKind),
      ...(rppLines.length
        ? parseRppStatement(rppLines, defaultInstitution, sourceKind, lines)
        : []),
    ];
    if (rows.length === 0 && /\btfsa\b/i.test(redactedText)) {
      rows = parseTfsaSummary(lines, defaultInstitution, sourceKind);
    }
    if (rows.length === 0 && /\bfhsa\b/i.test(redactedText)) {
      rows = parseFhsaDocument(lines, defaultInstitution, sourceKind);
    }
  } else {
    rows = parseGenericLines(lines, defaultInstitution, sourceKind);
  }

  rows = rows.map((row) => ({
    ...row,
    craFinal: statesCraTotal(row, documentType, redactedText, warnings),
  }));

  // Generic fallback pass if specialized parser found nothing
  if (rows.length === 0) {
    rows = parseGenericLines(lines, defaultInstitution, sourceKind);
  }

  // Receipts come from one brokerage, so only other documents can state the room.
  if (documentType !== 'BROKERAGE_RECEIPT' && documentType !== 'CRA_RRSP_RECEIPTS') {
    roomLimits = [...roomLimits, ...parseStatedRoom(lines)];
  }

  if (rows.length === 0 && roomLimits.length === 0) {
    warnings.push(
      'No contribution amounts could be automatically extracted from this document. You can inspect the extracted text preview below or add the year/amount manually.',
    );
  }

  const previewLines = lines
    .filter(
      (line) =>
        /\b((?:19|20)\d{2})\b/.test(line) ||
        /\$/.test(line) ||
        /\b(tfsa|rrsp|fhsa|resp|contribution|withdrawal|deducted|receipt|deduction\s+limit|available\s+.*room)\b/i.test(
          line,
        ),
    )
    .slice(0, 40);

  return {
    documentType,
    documentLabel,
    rows,
    roomLimits,
    warnings,
    previewLines,
  };
}
