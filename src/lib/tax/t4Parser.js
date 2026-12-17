/**
 * Parses extracted text from a Canadian T4 Statement of Remuneration Paid (PDF or pasted text)
 * into structured tax slip box values. Pure regex/line parsing — never calls external APIs.
 */

function parseMoney(raw) {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw).replace(/[$,\s]/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? Number(num.toFixed(2)) : null;
}

function extractAmountAfterMatch(text, patterns) {
  for (const regex of patterns) {
    const match = text.match(regex);
    if (match && match[1]) {
      const val = parseMoney(match[1]);
      if (val !== null) return val;
    }
  }
  return null;
}

export function parseT4SlipText(rawText = '') {
  const text = String(rawText || '').replace(/\r\n/g, '\n');
  if (!text.trim()) {
    return {
      taxYear: null,
      boxes: {
        box14: null,
        box16: null,
        box16a: null,
        box18: null,
        box20: null,
        box22: null,
        box44: null,
        box52: null,
      },
      detectedCount: 0,
      warnings: ['No text was found in the T4 document.'],
    };
  }

  // Detect 4-digit tax year near T4 or "Year"
  let taxYear = null;
  const yearMatch =
    text.match(/(?:Year|Ann[ée]e|Tax\s*year)\s*[:\-]?\s*(202[0-9])/i) ||
    text.match(/\b(202[3-7])\b/);
  if (yearMatch) {
    taxYear = Number(yearMatch[1]);
  }

  const numPattern = '([0-9]{1,3}(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?|[0-9]+(?:\\.[0-9]{1,2})?)';

  const box14 = extractAmountAfterMatch(text, [
    new RegExp(`(?:Box\\s*14|\\b14\\b[^\\n]*Employment\\s*income)[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
    new RegExp(`Employment\\s*income[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
  ]);

  const box22 = extractAmountAfterMatch(text, [
    new RegExp(`(?:Box\\s*22|\\b22\\b[^\\n]*Income\\s*tax\\s*deducted)[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
    new RegExp(`Income\\s*tax\\s*deducted[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
  ]);

  const box16 = extractAmountAfterMatch(text, [
    new RegExp(`(?:Box\\s*16(?!A)|\\b16\\b[^\\n]*CPP\\s*contributions)[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
    new RegExp(`Employee['’]?s?\\s*CPP\\s*contributions[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
  ]);

  const box16a = extractAmountAfterMatch(text, [
    new RegExp(`(?:Box\\s*16A|\\b16A\\b[^\\n]*CPP2)[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
    new RegExp(`second\\s*CPP\\s*contributions[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
  ]);

  const box18 = extractAmountAfterMatch(text, [
    new RegExp(`(?:Box\\s*18|\\b18\\b[^\\n]*EI\\s*premiums)[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
    new RegExp(`Employee['’]?s?\\s*EI\\s*premiums[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
  ]);

  const box20 = extractAmountAfterMatch(text, [
    new RegExp(`(?:Box\\s*20|\\b20\\b[^\\n]*RPP\\s*contributions)[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
    new RegExp(`RPP\\s*contributions[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
  ]);

  const box44 = extractAmountAfterMatch(text, [
    new RegExp(`(?:Box\\s*44|\\b44\\b[^\\n]*Union\\s*dues)[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
    new RegExp(`Union\\s*dues[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
  ]);

  const box52 = extractAmountAfterMatch(text, [
    new RegExp(`(?:Box\\s*52|\\b52\\b[^\\n]*Pension\\s*adjustment)[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
    new RegExp(`Pension\\s*adjustment[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
  ]);

  const boxes = { box14, box16, box16a, box18, box20, box22, box44, box52 };
  const detectedCount = Object.values(boxes).filter((v) => v !== null).length;
  const warnings = [];
  if (detectedCount === 0) {
    warnings.push(
      'Could not automatically match T4 box numbers (14, 22, 16, 18). You can enter or adjust the T4 boxes directly below.'
    );
  } else if (box14 === null) {
    warnings.push('Box 14 (Employment income) was not detected — please enter it manually.');
  }

  return {
    taxYear,
    boxes,
    detectedCount,
    warnings,
  };
}

/**
 * Auto-detects and parses Canadian tax slips and receipts:
 * - T4 (Employment income & deductions)
 * - T2202 (Tuition certificate -> Spouse Tuition Transfer)
 * - RRSP / T4FHSA contribution receipts
 * - Child Care receipts
 * - Charitable Donation receipts
 */
export function parseTaxDocumentText(rawText = '') {
  const text = String(rawText || '').replace(/\r\n/g, '\n');
  if (!text.trim()) {
    return {
      docType: 'unknown',
      taxYear: null,
      boxes: {
        box14: null,
        box16: null,
        box16a: null,
        box18: null,
        box20: null,
        box22: null,
        box44: null,
        box52: null,
      },
      receipts: {
        rrsp: null,
        fhsa: null,
        childCare: null,
        wfh: null,
        tuition: null,
        donations: null,
      },
      detectedCount: 0,
      warnings: ['No text was found in the uploaded document.'],
    };
  }

  const numPattern = '([0-9]{1,3}(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?|[0-9]+(?:\\.[0-9]{1,2})?)';
  const yearMatch =
    text.match(/(?:Year|Ann[ée]e|Tax\s*year)\s*[:\-]?\s*(202[0-9])/i) ||
    text.match(/\b(202[3-7])\b/);
  const taxYear = yearMatch ? Number(yearMatch[1]) : null;

  const isT4 =
    /\bT4\b(?!FHSA)/i.test(text) ||
    /Statement\s+of\s+Remuneration\s+Paid/i.test(text) ||
    /Box\s*14\b/i.test(text);

  const t4Result = isT4
    ? parseT4SlipText(text)
    : {
        taxYear,
        boxes: {
          box14: null,
          box16: null,
          box16a: null,
          box18: null,
          box20: null,
          box22: null,
          box44: null,
          box52: null,
        },
        detectedCount: 0,
        warnings: [],
      };

  const isT2202 =
    /T2202/i.test(text) || /Tuition\s+and\s+Enrolment\s+Certificate/i.test(text);
  const isRrsp =
    /RRSP/i.test(text) || /Registered\s+Retirement\s+Savings\s+Plan/i.test(text);
  const isFhsa =
    /T4FHSA|FHSA/i.test(text) || /First\s+Home\s+Savings\s+Account/i.test(text);
  const isChildCare =
    /child\s*care|childcare|daycare|before\s+and\s+after\s+school/i.test(text);
  const isWfh =
    /T2200|T777|work[\s-]+from[\s-]+home|home\s+office|employment\s+expenses/i.test(text);
  const isDonation =
    /official\s+donation\s+receipt|eligible\s+amount\s+of\s+gift|charitable\s+donation/i.test(text);

  const tuition = isT2202
    ? extractAmountAfterMatch(text, [
        new RegExp(`Total\\s+eligible\\s+tuition[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
        new RegExp(`Eligible\\s+tuition\\s+fees[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
        new RegExp(`Tuition\\s+fees[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
      ])
    : null;

  const rrsp = isRrsp
    ? extractAmountAfterMatch(text, [
        new RegExp(`Total\\s+(?:RRSP\\s+)?contributions[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
        new RegExp(`RRSP\\s+contribution(?:s)?\\s+(?:amount|receipt)?[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
        new RegExp(`(?:First\\s+60\\s+days|Remainder\\s+of\\s+(?:the\\s+)?year)[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
        new RegExp(`Amount\\s+contributed[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
      ])
    : null;

  const fhsa = isFhsa
    ? extractAmountAfterMatch(text, [
        new RegExp(`(?:Box\\s*18|FHSA\\s+contributions|Total\\s+FHSA\\s+contributions)[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
        new RegExp(`Amount\\s+contributed[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
      ])
    : null;

  const childCare = isChildCare
    ? extractAmountAfterMatch(text, [
        new RegExp(`(?:Total\\s+(?:amount\\s+)?paid|Total\\s+child\\s*care|Amount\\s+paid|Receipt\\s+total)[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
        new RegExp(`(?:Fee|Amount|Total)[^\\d\\n]{0,30}\\$?${numPattern}`, 'i'),
      ])
    : null;

  const wfh = isWfh
    ? extractAmountAfterMatch(text, [
        new RegExp(`(?:Total\\s+(?:employment|home\\s+office|WFH)\\s+expenses|Allowable\\s+employment\\s+expenses|Home\\s+office\\s+expenses)[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
        new RegExp(`(?:Line\\s*22900|Total\\s+expenses)[^\\d\\n]{0,30}\\$?${numPattern}`, 'i'),
      ])
    : null;

  const donations = isDonation
    ? extractAmountAfterMatch(text, [
        new RegExp(`Eligible\\s+amount\\s+of\\s+gift[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
        new RegExp(`(?:Total\\s+donation|Donation\\s+amount|Amount\\s+received)[^\\d\\n]{0,40}\\$?${numPattern}`, 'i'),
      ])
    : null;

  const receipts = { rrsp, fhsa, childCare, wfh, tuition, donations };
  const receiptCount = Object.values(receipts).filter((v) => v !== null).length;
  const detectedCount = t4Result.detectedCount + receiptCount;

  let docType = 'unknown';
  if (t4Result.detectedCount > 0) docType = 'T4';
  else if (tuition !== null) docType = 'T2202';
  else if (wfh !== null) docType = 'T2200 / WFH';
  else if (rrsp !== null) docType = 'RRSP Receipt';
  else if (fhsa !== null) docType = 'FHSA Receipt';
  else if (childCare !== null) docType = 'Child Care Receipt';
  else if (donations !== null) docType = 'Donation Receipt';

  const warnings = [];
  if (detectedCount === 0) {
    warnings.push(
      'Could not automatically match T4 boxes or receipt totals. You can paste the text or enter the amounts manually below.'
    );
  }

  return {
    docType,
    taxYear: t4Result.taxYear || taxYear,
    boxes: t4Result.boxes,
    receipts,
    detectedCount,
    warnings,
  };
}
