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

  const numPattern = '([0-9]{1,3}(?:,[0-9]{3})+(?:\\.[0-9]{1,2})?|[0-9]+(?:\\.[0-9]{1,2})?)';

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

const PROVINCE_CODES = /\b(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT|ZZ|US)\b/;

/**
 * Box 10, the province of employment: the code after its label ("Province of employment",
 * "Province d'emploi" or "Box 10"), or null when it isn't clear. Codes are capitals on the slip,
 * so "on" in a sentence is never taken for Ontario.
 */
export function readProvinceOfEmployment(rawText = '') {
  const text = String(rawText || '');
  const label = /province\s+of\s+employment|province\s+d['’]emploi|\bbox\s*10\b/gi;
  let match;
  while ((match = label.exec(text)) !== null) {
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 40);
    const code = after.match(PROVINCE_CODES);
    if (code) return code[1];
  }
  return null;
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

  const numPattern = '([0-9]{1,3}(?:,[0-9]{3})+(?:\\.[0-9]{1,2})?|[0-9]+(?:\\.[0-9]{1,2})?)';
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
    provinceOfEmployment: isT4 ? readProvinceOfEmployment(text) : null,
    boxes: t4Result.boxes,
    receipts,
    detectedCount,
    warnings,
  };
}

// The CRA T4 form: where each box's amount sits, from the year at the top of the slip. Rows are
// counted down from the year (in PDF points), the two columns by where the amount ends. Payroll
// providers print on this form, with the labels drawn rather than written, so only the amounts
// are text: their place on the slip says which box they are.
const T4_ROWS = [
  [38, 'box14', 'box22'],
  [71, 'box16', null],
  [110, 'box16a', null],
  [142, null, null],
  [174, 'box18', 'box44'],
  [206, 'box20', null],
  [238, 'box52', null],
];
const ROW_SLACK = 12;
const MONEY = /^[0-9]{1,3}(?:,[0-9]{3})*\.[0-9]{2}$|^[0-9]+\.[0-9]{2}$/;

function slipBoxes(items, year) {
  const boxes = {};
  for (const item of items) {
    const str = String(item?.str || '').trim();
    if (!MONEY.test(str)) continue;
    const dy = year.y - item.y;
    const end = item.x + Number(item.width || 0) - year.x;
    const row = T4_ROWS.find(([offset]) => Math.abs(dy - offset) <= ROW_SLACK);
    if (!row) continue;
    const key = end > 90 && end <= 200 ? row[1] : end > 200 && end <= 320 ? row[2] : null;
    if (key && boxes[key] === undefined) boxes[key] = parseMoney(str);
  }
  return boxes;
}

/**
 * The boxes of a T4 on the CRA form, from where its amounts sit on the page:
 * { taxYear, boxes, detectedCount }, or null when it does not look like one.
 */
export function readT4FromPositions(pagesItems = []) {
  let best = null;
  for (const items of pagesItems || []) {
    const years = (items || []).filter((item) => /^20[0-9]{2}$/.test(String(item?.str || '').trim()));
    for (const year of years) {
      const found = slipBoxes(items, year);
      const count = Object.keys(found).length;
      // The highest slip of the page first, as the copies below it are the same.
      if (count > 0 && (!best || count > best.count || (count === best.count && year.y > best.y))) {
        best = { count, y: year.y, taxYear: Number(String(year.str).trim()), found };
      }
    }
    if (best) break;
  }
  if (!best || best.found.box14 === undefined) return null;
  const boxes = { box14: null, box16: null, box16a: null, box18: null, box20: null, box22: null, box44: null, box52: null };
  for (const [key, value] of Object.entries(best.found)) boxes[key] = value;
  return { taxYear: best.taxYear, boxes, detectedCount: best.count };
}

/** A parsed document with the T4 boxes read from their place on the form, when text did not give them. */
export function withT4Positions(result, positioned) {
  if (!positioned || (result.boxes?.box14 ?? null) !== null) return result;
  const detectedCount = result.detectedCount - (result.boxes ? Object.values(result.boxes).filter((v) => v !== null).length : 0) + positioned.detectedCount;
  return {
    ...result,
    docType: 'T4',
    taxYear: positioned.taxYear || result.taxYear,
    boxes: positioned.boxes,
    detectedCount,
    warnings: [],
  };
}

// A photo of a T4, read by OCR on the device. The printed box number comes just before its amount,
// and the cents are a cell of their own, so "14 48210 37" is box 14, $48,210.37. The words are read
// in order, whatever lines the OCR put them on. Cents are required: they tell an amount from the
// other numbers on the slip.
const OCR_BOXES = { '14': 'box14', '16': 'box16', '16A': 'box16a', '18': 'box18', '20': 'box20', '22': 'box22', '44': 'box44', '52': 'box52' };
// More than any T4 holds: a reading over this is not that box
const OCR_MAX = { box16: 5000, box16a: 600, box18: 1500, box20: 40000, box44: 20000, box52: 40000, box14: 9999999, box22: 9999999 };
const BOX_CODE = /^(1[0-9]|2[0-9]|[3-8][0-9]|16A|17A)$/;
const DOLLARS = /^\d{1,7}$|^\d{1,3}(?:,\d{3})+$/;
const WITH_CENTS = /^(\d{1,7}|\d{1,3}(?:,\d{3})+)[.,](\d{2})$/;

// OCR noise between a box number and its amount: a short word with no digits ("Z", "love")
const isStray = (word) => Boolean(word) && !/\d/.test(word) && word.length <= 4;

// The amount starting at words[i]: { value, used, score }. Score 3: dollars and cents read
// apart or with a point; 1: the cents stuck to the dollars ("4821037"), a guess.
function amountAt(words, i) {
  const [a, b, c] = [words[i], words[i + 1], words[i + 2]];
  const joined = a?.match(WITH_CENTS);
  if (joined) return { value: parseMoney(`${joined[1].replace(/,/g, '')}.${joined[2]}`), used: 1, score: 3 };
  if (!a || !DOLLARS.test(a)) return null;
  // A box number is never the dollars: "14 22 41" is two box numbers, not $22.41
  if (BOX_CODE.test(a)) return null;
  // "1 077 48": thousands spaced apart
  if (/^\d{1,3}$/.test(a) && /^\d{3}$/.test(b || '') && /^\d{2}$/.test(c || '')) {
    return { value: parseMoney(`${a}${b}.${c}`), used: 3, score: 3 };
  }
  // One digit then two ("5 52") is noise more often than $5.52
  if (/^\d{2}$/.test(b || '') && a.length >= 2) return { value: parseMoney(`${a.replace(/,/g, '')}.${b}`), used: 2, score: 3 };
  if (/^\d{5,9}$/.test(a)) return { value: parseMoney(`${a.slice(0, -2)}.${a.slice(-2)}`), used: 1, score: 1 };
  return null;
}

/** Box amounts from the OCR text of a T4 photo: { taxYear, boxes, detectedCount }, or null. */
export function readT4FromOcrText(rawText = '') {
  const text = String(rawText || '').replace(/[Oo](?=\d)|(?<=\d)[Oo]/g, '0');
  const words = text.split(/[\s|\][:;!)(_$]+/).filter(Boolean);
  const best = {};
  // Words read as part of an amount ("666 22": the 22 is cents) are not box numbers
  const used = new Set();
  const offer = (key, amount, at) => {
    if (!key || !amount || amount.value === null || amount.value > OCR_MAX[key]) return;
    const held = best[key];
    if (!held || amount.score > held.score) best[key] = { ...amount, at };
  };
  for (let i = 0; i < words.length; i += 1) {
    if (used.has(i) || !BOX_CODE.test(words[i].toUpperCase())) continue;
    // Box numbers side by side ("14 22"), then their amounts in the same order
    const codes = [];
    let j = i;
    while (j < words.length && codes.length < 3 && BOX_CODE.test(words[j].toUpperCase())) {
      codes.push(words[j].toUpperCase());
      j += 1;
    }
    // A stray mark between the box number and its amount
    if (isStray(words[j])) j += 1;
    for (const code of codes) {
      const amount = amountAt(words, j);
      if (!amount) break;
      offer(OCR_BOXES[code], amount, j);
      for (let k = j; k < j + amount.used; k += 1) used.add(k);
      j += amount.used;
    }
  }
  // Box 22 sits beside box 14: the amount right after box 14's, when its own number was not read
  if (best.box14 && !best.box22) {
    let k = best.box14.at + best.box14.used;
    if (isStray(words[k])) k += 1;
    const next = amountAt(words, k);
    if (next && next.value < best.box14.value) offer('box22', { ...next, score: next.score - 1 }, best.box14.at);
  }
  if (best.box22 && best.box14 && best.box22.value >= best.box14.value) delete best.box22;
  if (!best.box14) return null;
  const yearMatch = text.match(/\b(20[2-3][0-9])\b/);
  const boxes = { box14: null, box16: null, box16a: null, box18: null, box20: null, box22: null, box44: null, box52: null };
  for (const [key, found] of Object.entries(best)) boxes[key] = found.value;
  return { taxYear: yearMatch ? Number(yearMatch[1]) : null, boxes, detectedCount: Object.keys(best).length };
}

/** The boxes and receipts in the OCR text of a photo, read as a T4 first and as text after. */
export function parseTaxPhotoText(rawText = '') {
  const result = parseTaxDocumentText(String(rawText || '').replace(/(\d)[ |]+(\d{2})(?!\d)/g, '$1.$2'));
  const fromBoxes = readT4FromOcrText(rawText);
  // On a photo the printed box number sits beside the label, so the label reading would take
  // "22" for the amount: the T4 boxes come from the box numbers only.
  const receiptCount = Object.values(result.receipts || {}).filter((v) => v !== null).length;
  const merged = fromBoxes
    ? { ...result, docType: 'T4', taxYear: fromBoxes.taxYear || result.taxYear, boxes: fromBoxes.boxes, detectedCount: receiptCount + fromBoxes.detectedCount }
    : {
        ...result,
        docType: receiptCount > 0 && result.docType === 'T4' ? 'unknown' : result.docType,
        boxes: Object.fromEntries(Object.keys(result.boxes).map((k) => [k, null])),
        detectedCount: receiptCount,
      };
  const warnings = merged.detectedCount > 0
    ? ['Read from a photo: check each amount against your slip.']
    : ['Could not read the boxes from this photo. Try a flat, well-lit photo of one slip, or enter the amounts below.'];
  return { ...merged, warnings };
}

// Forms where the box numbers are text and each amount sits in its box beside the number, the
// dollars and the cents apart with no point ("14 · 70123 · 45"). The amount is on the box
// number's line and ends before the next box, about 120 points to the right.
const BOX_CODES = { '14': 'box14', '16': 'box16', '16A': 'box16a', '18': 'box18', '20': 'box20', '22': 'box22', '44': 'box44', '52': 'box52' };
const BOX_WIDTH = 112;
const LINE_SLACK = 8;

function amountInBox(items, code) {
  const inBox = items
    .filter((it) => {
      const s = String(it?.str || '').trim();
      return s && it !== code && it.x > code.x + 2 && it.x < code.x + BOX_WIDTH && Math.abs(it.y - code.y) <= LINE_SLACK;
    })
    .sort((a, b) => a.x - b.x)
    .map((it) => String(it.str).trim());
  for (let i = 0; i < inBox.length; i += 1) {
    const joined = inBox[i].match(/^(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})$/);
    if (joined) return parseMoney(`${joined[1].replace(/,/g, '')}.${joined[2]}`);
    if (/^(\d{1,3}(?:,\d{3})+|\d+)$/.test(inBox[i]) && /^\d{2}$/.test(inBox[i + 1] || '')) {
      return parseMoney(`${inBox[i].replace(/,/g, '')}.${inBox[i + 1]}`);
    }
  }
  return null;
}

/** The boxes of a T4 whose box numbers are text: { taxYear, boxes, detectedCount }, or null. */
export function readT4FromBoxNumbers(pagesItems = []) {
  for (const items of pagesItems || []) {
    const found = {};
    // The highest copy of each box first: the copies below it are the same
    const codes = (items || [])
      .filter((it) => BOX_CODES[String(it?.str || '').trim().toUpperCase()])
      .sort((a, b) => b.y - a.y);
    for (const code of codes) {
      const key = BOX_CODES[String(code.str).trim().toUpperCase()];
      if (found[key] !== undefined) continue;
      const value = amountInBox(items, code);
      if (value !== null) found[key] = value;
    }
    if (found.box14 === undefined) continue;
    const year = (items || []).map((it) => String(it?.str || '').trim()).find((s) => /^20[0-9]{2}$/.test(s));
    const boxes = { box14: null, box16: null, box16a: null, box18: null, box20: null, box22: null, box44: null, box52: null };
    Object.assign(boxes, found);
    return { taxYear: year ? Number(year) : null, boxes, detectedCount: Object.keys(found).length };
  }
  return null;
}
