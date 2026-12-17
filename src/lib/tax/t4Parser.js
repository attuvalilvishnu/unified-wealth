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
