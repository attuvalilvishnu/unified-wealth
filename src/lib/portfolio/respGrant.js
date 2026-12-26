/**
 * The basic Canada Education Savings Grant for one RESP beneficiary and year, with the unused
 * grant room carried forward from earlier years. Rules, from canada.ca:
 * https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/registered-education-savings-plans-resps/canada-education-savings-programs-cesp/canada-education-savings-grant-cesg.html
 * https://www.canada.ca/content/dam/canada/employment-social-development/migration/documents/assets/portfolio/docs/en/reports/resp_promoters/infocapsules/ic-11-cesg.pdf
 * - 20% of contributions: at most $500 a year, or $1,000 when there is unused room from earlier years.
 * - $500 of grant room is added each year from birth (since 2007) to the year the child turns 17.
 * - At most $7,200 in a lifetime, the additional CESG included (which does not carry forward).
 *   Grants above 20% of a year's contributions are taken as the Canada Learning Bond or the
 *   additional CESG: they use no basic grant room.
 * - In the years the child turns 16 and 17, only if $2,000 was put in before the end of the year
 *   they turned 15, or at least $100 a year in any 4 years before then.
 */

export const CESG = {
  rate: 0.2,
  yearlyRoom: 500,
  yearlyMax: 1000,
  lifetimeMax: 7200,
  lastAge: 17,
  firstRoomYear: 2007,
};

const money = (value) => Math.round(Math.max(0, Number(value) || 0) * 100) / 100;

/**
 * @param {object} options
 * @param {number} options.birthYear the beneficiary's year of birth
 * @param {number} options.year the year to work out
 * @param {Array<{year: string|number, contributions: number, grants: number}>} options.byYear
 *   contributions and grants by year (grants counted for the year they were paid on)
 * @param {number} [options.priorGrants] grants received before the records here, if any
 * @param {object} [options.kindsByYear] the grants split by kind (grantsByKindAndYear): without it,
 *   anything above 20% of a year's contributions is taken as the CLB or the additional CESG
 * @returns {null | object} null without a year of birth
 */
export function respGrantForYear({ birthYear, year, byYear = [], priorGrants = 0, kindsByYear = null }) {
  const born = Number(birthYear);
  const y = Number(year);
  if (!Number.isInteger(born) || born < 1990 || born > y) return null;
  const kindRow = (yr) => kindsByYear?.[String(yr)] || { basic: 0, additional: 0, other: 0 };
  const years = new Set([...byYear.map((row) => Number(row.year)), ...Object.keys(kindsByYear || {}).map(Number)]);
  const rows = [...years].map((yr) => {
    const row = byYear.find((r) => Number(r.year) === yr) || {};
    const kinds = kindRow(yr);
    return {
      year: yr,
      contributions: money(row.contributions),
      grants: kindsByYear ? money(kinds.basic + kinds.additional + kinds.other) : money(row.grants),
      basic: kinds.basic,
      additional: kinds.additional,
    };
  });
  // The basic CESG of a year. Without the kinds: at most 20% of that year's contributions (and
  // $1,000), anything more being the Canada Learning Bond or the additional CESG (no grant room).
  const basicOf = (row) =>
    kindsByYear ? Math.min(row.basic, CESG.yearlyMax) : Math.min(row.grants, row.contributions * CESG.rate, CESG.yearlyMax);
  // The additional CESG counts in the $7,200 lifetime limit too
  const additionalOf = (row) => (kindsByYear ? row.additional : 0);
  const before = rows.filter((row) => row.year < y);
  const thisYear = rows.find((row) => row.year === y) || { contributions: 0, grants: 0, basic: 0, additional: 0 };
  const basicBefore = money(before.reduce((sum, row) => sum + basicOf(row), 0) + money(priorGrants));
  const additionalBefore = money(before.reduce((sum, row) => sum + additionalOf(row), 0));
  const otherGrants = money(rows.reduce((sum, row) => sum + row.grants - basicOf(row), 0));
  // Years whose grants are more than that year's contributions allow: likely a payment marked as
  // the wrong kind. The basic grant is 20% of the year's contributions, at most $1,000; the
  // additional CESG at most 20% of the first $500.
  const maxBasic = (row) => money(Math.min(row.contributions * CESG.rate, YEARLY_MAX_BY_KIND.CESG));
  const maxAdditional = (row) => money(Math.min(row.contributions, 500) * CESG.rate);
  const overYears = kindsByYear
    ? rows
        .sort((a, b) => a.year - b.year)
        .flatMap((row) => [
          ...(row.basic > maxBasic(row) + 0.005
            ? [{ year: row.year, kind: 'CESG', amount: row.basic, max: maxBasic(row), contributions: row.contributions }]
            : []),
          ...(row.additional > maxAdditional(row) + 0.005
            ? [
                {
                  year: row.year,
                  kind: 'A-CESG',
                  amount: row.additional,
                  max: maxAdditional(row),
                  contributions: row.contributions,
                },
              ]
            : []),
        ])
    : [];
  const lastYear = born + CESG.lastAge;
  const age = y - born;

  // Room built up before this year, less the basic grant already paid on it
  const roomYears = Math.max(0, Math.min(y, lastYear + 1) - Math.max(born, CESG.firstRoomYear));
  const carriedForward = money(roomYears * CESG.yearlyRoom - basicBefore);
  const lifetimeLeft = money(CESG.lifetimeMax - basicBefore - additionalBefore);
  const ended = y > lastYear;
  const available = ended
    ? 0
    : money(Math.min(CESG.yearlyRoom + Math.min(carriedForward, CESG.yearlyMax - CESG.yearlyRoom), lifetimeLeft));
  const contributionForMax = money(available / CESG.rate);
  const earned = money(Math.min(thisYear.contributions * CESG.rate, available));
  const receivedBasic = money(Math.min(kindsByYear ? thisYear.basic : thisYear.grants, earned));

  // Ages 16 and 17: grant only with enough put in by the end of the year they turned 15
  const byFifteen = rows.filter((row) => row.year <= born + 15);
  const lateYearsOk =
    byFifteen.reduce((sum, row) => sum + row.contributions, 0) >= 2000 ||
    byFifteen.filter((row) => row.contributions >= 100).length >= 4;

  return {
    year: y,
    age,
    lastYear,
    ended,
    carriedForward: ended ? 0 : Math.min(carriedForward, lifetimeLeft),
    // After this year's grant: the basic and additional CESG paid or earned so far (the CLB is not in the $7,200)
    lifetimeLeft: money(lifetimeLeft - earned - additionalOf(thisYear)),
    available,
    contributionForMax,
    contributed: thisYear.contributions,
    contributionLeft: money(contributionForMax - thisYear.contributions),
    earned,
    left: money(available - earned),
    received: receivedBasic,
    // Earned on this year's contributions but not paid yet: the grant usually follows within weeks
    pending: money(earned - receivedBasic),
    // Unused room after this year, if the year's grant is all taken
    roomAfter: ended ? 0 : money(carriedForward + CESG.yearlyRoom - available),
    // Grants above the basic 20%: Canada Learning Bond or additional CESG
    otherGrants,
    overYears,
    // Years 16 and 17 without enough put in before: may get no grant (the records may not go back far enough to tell)
    lateYearsAtRisk: !ended && age >= 16 && !lateYearsOk,
  };
}

export const GRANT_KINDS = {
  CESG: { kind: 'CESG', label: 'Basic grant', usesRoom: true, tiedToContributions: true },
  'A-CESG': { kind: 'A-CESG', label: 'Additional CESG (family income)', usesRoom: false, tiedToContributions: true },
  CLB: { kind: 'CLB', label: 'Canada Learning Bond', usesRoom: false, tiedToContributions: false },
  Provincial: { kind: 'Provincial', label: 'Provincial grant', usesRoom: false, tiedToContributions: false },
};

/** The most a year can hold: the basic CESG with carry-forward, and the additional CESG (20% of the first $500). */
export const YEARLY_MAX_BY_KIND = { CESG: 1000, 'A-CESG': 100 };

/**
 * What a government payment into an RESP is: the kind the user chose for it, if any, else read from
 * how the provider describes it. A payment that doesn't say is taken as the basic grant and marked
 * `assumed`, for the user to check. `{ kind, label, usesRoom, tiedToContributions, assumed?, chosen? }`.
 */
export function grantKind(description = '', chosen) {
  if (chosen && GRANT_KINDS[chosen]) return { ...GRANT_KINDS[chosen], chosen: true };
  const text = String(description);
  if (/\bclb\b|learning\s*bond/i.test(text)) return { ...GRANT_KINDS.CLB };
  if (/\ba-?cesg\b|additional/i.test(text)) return { ...GRANT_KINDS['A-CESG'] };
  if (/\bbctesg\b|\bqesi\b|provincial/i.test(text)) return { ...GRANT_KINDS.Provincial };
  if (/\bcesg\b|education\s*savings\s*grant/i.test(text)) return { ...GRANT_KINDS.CESG };
  return { ...GRANT_KINDS.CESG, assumed: true };
}

/**
 * The grants by the year of contributions they count for, split by kind:
 * `{ [year]: { basic, additional, other } }` (other: the Canada Learning Bond and provincial grants).
 */
export function grantsByKindAndYear(grants = [], chosenKinds = {}) {
  const out = {};
  for (const item of grants) {
    const { kind } = grantKind(item.description, chosenKinds[item.id]);
    const key = kind === 'CESG' ? 'basic' : kind === 'A-CESG' ? 'additional' : 'other';
    const parts = item.parts?.length ? item.parts : [{ year: item.year, amount: item.amount }];
    for (const part of parts) {
      const y = String(part.year);
      out[y] = out[y] || { basic: 0, additional: 0, other: 0 };
      out[y][key] = money(out[y][key] + Number(part.amount || 0));
    }
  }
  return out;
}

/**
 * The payments that don't say what they are and don't fit as the basic grant: more than 20% of the
 * year's contributions (at most $1,000), after the payments known to be the basic grant. One that
 * fits is the basic grant and needs no check. Returns a Set of transaction ids.
 */
export function grantsToCheck(grants = [], chosenKinds = {}, byYear = []) {
  const limit = {};
  for (const row of byYear) {
    limit[String(row.year)] = money(Math.min(money(row.contributions) * CESG.rate, CESG.yearlyMax));
  }
  const used = {};
  const partsOf = (item) => (item.parts?.length ? item.parts : [{ year: item.year, amount: item.amount }]);
  const add = (item) => {
    for (const part of partsOf(item)) {
      const y = String(part.year);
      used[y] = money((used[y] || 0) + Number(part.amount || 0));
    }
  };
  const withKind = grants.map((item) => ({ item, kind: grantKind(item.description, chosenKinds[item.id]) }));
  // Known basic grants take the room first
  withKind.filter(({ kind }) => kind.kind === 'CESG' && !kind.assumed).forEach(({ item }) => add(item));
  const toCheck = new Set();
  withKind
    .filter(({ kind }) => kind.assumed)
    .sort((a, b) => String(a.item.transactionDate).localeCompare(String(b.item.transactionDate)))
    .forEach(({ item }) => {
      const fits = partsOf(item).every(
        (part) => (used[String(part.year)] || 0) + Number(part.amount || 0) <= (limit[String(part.year)] || 0) + 0.005
      );
      if (fits) add(item);
      else toCheck.add(item.id);
    });
  return toCheck;
}

/**
 * The Canada Learning Bond: $500 the first year, then $100 for each year the family is eligible
 * (by family income), up to and including age 15, at most $2,000. Benefit years run July to June.
 * https://www.canada.ca/en/services/benefits/education/education-savings/estimating-amounts.html
 * The additional CESG: 10% or 20% (by family income) of the first $500 put in each year, to the end
 * of the year the child turns 17, with no carry-forward.
 * https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/registered-education-savings-plans-resps/canada-education-savings-programs-cesp/canada-education-savings-grant-cesg.html
 */
export const CLB = { first: 500, yearly: 100, lifetimeMax: 2000, lastAge: 15 };
export const ACESG = { base: 500, rates: [0.1, 0.2] };

/**
 * What the additional CESG and the Canada Learning Bond may still pay this year. Family income
 * is not known here, so it goes by what was paid before: the additional CESG at the rate last
 * paid, and the bond's $100 if one was paid before and none yet in this benefit year.
 */
export function expectedOtherGrants({ birthYear, year, byYear = [], grants = [], chosenKinds = {}, today = new Date() }) {
  const y = Number(year);
  const born = Number(birthYear);
  const contributedIn = (yr) => money(byYear.find((row) => Number(row.year) === yr)?.contributions);
  const additional = {};
  const clbPaid = [];
  for (const item of grants) {
    const { kind } = grantKind(item.description, chosenKinds[item.id]);
    if (kind === 'A-CESG') {
      const parts = item.parts?.length ? item.parts : [{ year: item.year, amount: item.amount }];
      for (const part of parts) additional[Number(part.year)] = money((additional[Number(part.year)] || 0) + Number(part.amount || 0));
    } else if (kind === 'CLB') {
      clbPaid.push({ date: String(item.transactionDate), amount: money(item.amount) });
    }
  }

  // Additional CESG: the rate of the latest earlier year it was paid on
  const lastPaidYear = Object.keys(additional)
    .map(Number)
    .filter((yr) => yr < y && contributedIn(yr) > 0)
    .sort((a, b) => b - a)[0];
  let rate = null;
  if (lastPaidYear) {
    const paidRate = additional[lastPaidYear] / Math.min(contributedIn(lastPaidYear), ACESG.base);
    rate = ACESG.rates.reduce((best, r) => (Math.abs(r - paidRate) < Math.abs(best - paidRate) ? r : best));
  }
  const additionalReceived = additional[y] || 0;
  const additionalExpected =
    rate && Number.isInteger(born) && y <= born + CESG.lastAge
      ? money(rate * Math.min(contributedIn(y), ACESG.base) - additionalReceived)
      : 0;

  // Canada Learning Bond: $100 for the benefit year under way (July to June), if paid before
  const clbTotal = money(clbPaid.reduce((sum, p) => sum + p.amount, 0));
  const clbReceived = money(clbPaid.filter((p) => p.date.startsWith(String(y))).reduce((sum, p) => sum + p.amount, 0));
  const now = today instanceof Date ? today : new Date(today);
  const benefitYearStart = `${now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1}-07-01`;
  const paidThisBenefitYear = clbPaid.some((p) => p.date >= benefitYearStart);
  const clbExpected =
    clbTotal > 0 && !paidThisBenefitYear && Number.isInteger(born) && y - born <= CLB.lastAge && y === now.getFullYear()
      ? money(Math.min(CLB.yearly, CLB.lifetimeMax - clbTotal))
      : 0;

  return {
    additional: { byYear: additional, rate, received: additionalReceived, expected: Math.max(0, additionalExpected) },
    clb: { received: clbReceived, total: clbTotal, expected: Math.max(0, clbExpected), left: money(CLB.lifetimeMax - clbTotal) },
  };
}
