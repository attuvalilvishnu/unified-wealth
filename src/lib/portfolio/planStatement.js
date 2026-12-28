/**
 * A group plan's statement (Manulife's quarterly "Progress report", for one plan: a group RRSP,
 * a spousal RRSP or a pension plan): the plan, its value on the last day, the money that went in
 * (the member's and the employer's) and the funds it holds, with units and unit price. Read from
 * the PDF's text; nothing that names the member is kept.
 */
const MONEY = /\$\s*([\d,]+\.\d{2})/g;
const amounts = (line) =>
  [...String(line).matchAll(MONEY)].map((m) => Number(m[1].replace(/,/g, '')));

const MONTHS = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};
function isoDate(text) {
  const m = String(text || '').match(/([A-Za-z]+)\.?\s+(\d{1,2}),\s*((?:19|20)\d{2})/);
  // "September" or "Sep"
  const word = m && m[1].toLowerCase();
  const month =
    m &&
    (MONTHS[word] ||
      Object.entries(MONTHS).find(([name]) => name.startsWith(word) && word.length >= 3)?.[1]);
  if (!month) return null;
  return `${m[3]}-${String(month).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
}

/** Which plan the statement is of: 'spousal', 'rpp' or 'rrsp' (null when it does not say). */
function planOf(flat) {
  // A spousal plan says so apart from its name ("Membership type: Spousal")
  if (/membership type:?\s*spousal|spousal\s+(?:rrsp|registered|plan)/i.test(flat))
    return 'spousal';
  const at = flat.search(/plan you are a member of/i);
  const near = at >= 0 ? flat.slice(at, at + 240) : flat;
  if (/spousal/i.test(near)) return 'spousal';
  if (/registered pension plan|\bRPP\b|pension plan/i.test(near)) return 'rpp';
  if (/\bRRSP\b|retirement savings plan/i.test(near)) return 'rrsp';
  return null;
}

// "Target Date Funds 2331 ML BR LifePath Idx 2055 a y5 162.64437 $31.3000 $5,090.78 100.0%"
// One word of each column's title, in order, even when the titles take two lines ("Member
// Member Base Company Additional / Matched Unmatch Contribution Company Total")
const COLUMN_RE = /\b(member|flex|company|employer|total)\b/gi;

const FUND_RE =
  /(?:^|\s)(\d{3,6})\s+(.+?)\s+([\d,]+\.\d{3,6})\s+\$\s*([\d,]+\.\d{2,6})\s+\$\s*([\d,]+\.\d{2})\s+[\d.]+%\s*$/;

/** The market an asset class of a fund's mix puts money into (focus.js keys). */
export function focusOfAssetClass(name) {
  const text = String(name || '');
  if (/fixed income|bond|money market|cash/i.test(text))
    return /money market|cash/i.test(text) ? 'cash' : 'bond';
  if (/\b(cdn|canad)/i.test(text)) return 'canada';
  if (/\bu\.?s\.?\b|american/i.test(text)) return 'us';
  if (/int'?l|international|global|world|foreign|emerging/i.test(text)) return 'world';
  return 'other';
}

export function parsePlanStatement(text) {
  const raw = String(text || '');
  const flat = raw.replace(/\s+/g, ' ');
  if (!/progress report/i.test(flat) || !/manufacturers life|manulife/i.test(flat)) return null;
  const lines = raw.split('\n').map((l) => l.trim());

  const period = flat.match(
    /([A-Za-z]+\.?\s+\d{1,2},\s*(?:19|20)\d{2})\s+to\s+([A-Za-z]+\.?\s+\d{1,2},\s*(?:19|20)\d{2})/,
  );
  const valueLine = lines.find((l) => /^value on [A-Za-z]+\.?\s+\d{1,2},/i.test(l));
  const current = flat.match(/current value of your account is\s*\$\s*([\d,]+\.\d{2})/i);
  const value = valueLine
    ? amounts(valueLine).at(-1)
    : current
      ? Number(current[1].replace(/,/g, ''))
      : null;
  if (!(value >= 0) || value === null) return null;

  // The columns, as the statement names them: the member's own money (with flex dollars, which
  // an employer gives to put in), the company's, then the total
  const head = flat.match(/what happened in your plan this period(.*?)opening value/i)?.[1] || '';
  const columns = [...head.matchAll(COLUMN_RE)].map((m) => m[1].toLowerCase());
  const wentIn = amounts(lines.find((l) => /^plus money that went in/i.test(l)) || '');
  const byColumn =
    columns.length === wentIn.length ? columns.map((name, i) => [name, wentIn[i]]) : null;
  const sum = (test) =>
    byColumn
      ? Number(
          byColumn
            .filter(([name]) => test.test(name))
            .reduce((total, [, amount]) => total + amount, 0)
            .toFixed(2),
        )
      : null;
  const funds = [];
  for (const line of lines) {
    const m = line.match(FUND_RE);
    if (!m) continue;
    funds.push({
      code: m[1],
      name: m[2].trim(),
      units: Number(m[3].replace(/,/g, '')),
      price: Number(m[4].replace(/,/g, '')),
      value: Number(m[5].replace(/,/g, '')),
    });
  }
  const allPlans = flat.match(/group savings \(all plans\)\s*\$\s*([\d,]+(?:\.\d{2})?)/i);

  // The period in full: opening value, what came out, and growth in value (the market's part,
  // after fees), each the statement's total column
  const totalOf = (re) => {
    const line = lines.find((l) => re.test(l));
    return line ? (amounts(line).at(-1) ?? null) : null;
  };
  const opening = totalOf(/^opening value/i);
  const cameOut = totalOf(/^less money that came out/i);
  const growth = totalOf(/^plus growth in value/i);

  // Personal rates of return: this period, 1, 3, 5 and 10 years, and since the first
  // contribution (with its date); "–" when there is none
  const returnsLine = lines.find((l) => /^your personal rates of return\s+[\d–-]/i.test(l));
  const cells = returnsLine
    ? returnsLine
        .replace(/^your personal rates of return\s+/i, '')
        .trim()
        .split(/\s+/)
    : [];
  const pctOf = (cell) =>
    /^-?\d+(?:\.\d+)?%$/.test(cell || '') ? Number(cell.slice(0, -1)) : null;
  const firstLine = lines.find((l) => /^period\s+1 year/i.test(l)) || '';
  const returns =
    cells.length === 6
      ? {
          period: pctOf(cells[0]),
          oneYear: pctOf(cells[1]),
          threeYears: pctOf(cells[2]),
          fiveYears: pctOf(cells[3]),
          tenYears: pctOf(cells[4]),
          sinceFirst: pctOf(cells[5]),
          firstContribution: isoDate(firstLine),
        }
      : null;

  // The funds' target mix by asset class ("Asset Class  Percentage of your investment"), each
  // with the market it puts money into
  const assetMix = [];
  const mixAt = lines.findIndex((l) => /^asset class\s+percentage of your investment/i.test(l));
  if (mixAt >= 0) {
    for (const line of lines.slice(mixAt + 1, mixAt + 15)) {
      const m = line.match(/^(.+?)\s+(\d{1,3}(?:\.\d+)?)%$/);
      // The mix ends at the first line that is not a class (a fund row, with its $), or at 100%
      if (!m || m[1].includes('$')) break;
      assetMix.push({ name: m[1].trim(), pct: Number(m[2]), focus: focusOfAssetClass(m[1]) });
      if (assetMix.reduce((sum, row) => sum + row.pct, 0) >= 99.95) break;
    }
  }

  return {
    brokerage: 'Manulife',
    plan: planOf(flat),
    from: period ? isoDate(period[1]) : null,
    asOf: isoDate(valueLine) || (period ? isoDate(period[2]) : null),
    value,
    wentIn: wentIn.length
      ? {
          member: sum(/^(member|flex)$/),
          employer: sum(/^(company|employer)$/),
          total: wentIn.at(-1),
          columns: byColumn,
        }
      : null,
    opening,
    cameOut,
    growth,
    returns,
    funds,
    assetMix,
    allPlansValue: allPlans ? Number(allPlans[1].replace(/,/g, '')) : null,
  };
}
