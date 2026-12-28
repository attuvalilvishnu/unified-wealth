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
  const month = m && MONTHS[m[1].toLowerCase()];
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
    funds,
    allPlansValue: allPlans ? Number(allPlans[1].replace(/,/g, '')) : null,
  };
}
