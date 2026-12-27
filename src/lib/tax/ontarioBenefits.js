/**
 * Ontario's benefits paid from the return, tax-free and not on it: the Ontario Child Benefit
 * (with the CCB, monthly) and the Ontario Trillium Benefit (OTB): the Ontario sales tax credit
 * (OSTC), the Ontario energy and property tax credit (OEPTC, which needs the rent or property tax
 * paid, asked on the return's ON-BEN application) and the Northern Ontario energy credit (NOEC).
 * A year's return sets the payments from July of the next year to June of the one after: the
 * 2025 return sets July 2026 to June 2027. Tables are by that base year.
 *
 * Sources (canada.ca unless noted):
 * - OCB: guide T4114 for each benefit year (formspubs/pub/t4114/t4114-24e, -25e, -26e.pdf): the
 *   monthly maximum per child under 18 and the threshold. The 8% reduction: Ontario's Taxation
 *   Act, 2007, s. 104(5) ("C" is 8 per cent of adjusted income over the threshold),
 *   https://www.ontario.ca/laws/statute/07t11
 * - OSTC: services/child-family-benefits/provincial-territorial-programs/province-ontario.html
 *   (2024 and 2025 base years; 2023 from that page as archived in October 2024).
 * - OEPTC: the calculation sheets, provincial-territorial-programs/ontario-energy-property-tax-
 *   credit-oeptc-calculation-sheets/<year>-ontario-energy-property-tax-credit-calculation-sheets.html
 *   (and 2024-ontario-energy-property-tax-credit-oeptc-calculation-sheets.html).
 * - NOEC: provincial-territorial-programs/<year>-northern-ontario-energy-credit-noec-calculation-sheets.html
 */

// By base year (the return's year): payments run from July of the next year.
export const ONTARIO_BENEFIT_TABLES = {
  2023: {
    ocb: { monthly: 140, from: 25646 },
    ostc: { perPerson: 360, single: 27729, family: 34661 },
    oeptc: { energy: 277, propertyCap: 902, propertyBase: 69, seniorCap: 555, seniorBase: 589, single: 27729, family: 34661, seniorFamily: 41594 },
    noec: { single: [180, 48526], family: [277, 62391] },
  },
  2024: {
    ocb: { monthly: 143.91, from: 26364 },
    ostc: { perPerson: 371, single: 28506, family: 35632 },
    oeptc: { energy: 285, propertyCap: 927, propertyBase: 71, seniorCap: 570, seniorBase: 606, single: 28506, family: 35632, seniorFamily: 42758 },
    noec: { single: [185, 49885], family: [285, 64138] },
  },
  2025: {
    ocb: { monthly: 146.66, from: 26865 },
    ostc: { perPerson: 378, single: 29047, family: 36309 },
    oeptc: { energy: 290, propertyCap: 944, propertyBase: 73, seniorCap: 581, seniorBase: 617, single: 29047, family: 36309, seniorFamily: 43571 },
    noec: { single: [189, 50833], family: [290, 65356] },
  },
};

const RATES = { ocb: 0.08, ostc: 0.04, oeptc: 0.02, noec: 0.01 };
const round = (value) => Math.round(Math.max(0, value) * 100) / 100;

/**
 * The yearly amounts, and whether the tables were borrowed from the latest published year.
 * @param {object} o
 * @param {number} o.baseYear the return's year
 * @param {number} o.afni adjusted family net income (line 23600 of both spouses)
 * @param {boolean} o.partner a spouse or common-law partner at the year's end
 * @param {number} o.childrenUnder18 for the OCB
 * @param {number} o.childrenUnder19 for the OSTC
 * @param {boolean} [o.senior] 64 or older at the year's end (the OEPTC's seniors' amounts)
 * @param {number} [o.rent] rent paid in Ontario for the year
 * @param {number} [o.propertyTax] property tax paid in Ontario for the year
 * @param {boolean} [o.studentResidence] lived in a designated student residence
 * @param {boolean} [o.northern] lived in Northern Ontario
 */
export function ontarioBenefits({
  baseYear,
  afni,
  partner = false,
  childrenUnder18 = 0,
  childrenUnder19 = childrenUnder18,
  senior = false,
  rent = 0,
  propertyTax = 0,
  studentResidence = false,
  northern = false,
}) {
  const years = Object.keys(ONTARIO_BENEFIT_TABLES).map(Number);
  const estimate = !ONTARIO_BENEFIT_TABLES[baseYear];
  const tableYear = estimate ? Math.max(...years) : Number(baseYear);
  const t = ONTARIO_BENEFIT_TABLES[tableYear];
  const income = Math.max(0, Number(afni) || 0);
  const family = partner || childrenUnder19 > 0;

  // OCB: the monthly maximum for each child under 18, less 8% of income over the threshold
  const ocbMax = t.ocb.monthly * 12 * childrenUnder18;
  const ocb = childrenUnder18 > 0 ? round(ocbMax - RATES.ocb * Math.max(0, income - t.ocb.from)) : 0;

  // OSTC: an amount for each adult and child, less 4% of income over the single or family level
  const people = 1 + (partner ? 1 : 0) + childrenUnder19;
  const ostc = round(t.ostc.perPerson * people - RATES.ostc * Math.max(0, income - (family ? t.ostc.family : t.ostc.single)));

  // OEPTC: an energy part and a property tax part from the occupancy cost (20% of rent plus
  // property tax, $25 for a student residence), less 2% of income over the level
  const occupancy = Math.max(0, Number(rent) || 0) * 0.2 + Math.max(0, Number(propertyTax) || 0) + (studentResidence ? 25 : 0);
  let oeptc = 0;
  if (occupancy > 0) {
    const o = t.oeptc;
    const energy = Math.min(occupancy - (studentResidence ? 25 : 0), o.energy);
    const property = Math.min(occupancy, Math.min(occupancy * 0.1, senior ? o.seniorCap : o.propertyCap) + (senior ? o.seniorBase : o.propertyBase));
    const from = senior ? (family ? o.seniorFamily : o.family) : family ? o.family : o.single;
    oeptc = round(Math.max(0, energy) + property - RATES.oeptc * Math.max(0, income - from));
  }

  // NOEC: in Northern Ontario, with rent or property tax paid, less 1% of income over the level
  let noec = 0;
  if (northern && occupancy > 0) {
    const [amount, from] = family ? t.noec.family : t.noec.single;
    noec = round(amount - RATES.noec * Math.max(0, income - from));
  }

  const otb = round(ostc + oeptc + noec);
  return { ocb, ocbMonthly: round(ocb / 12), ostc, oeptc, noec, otb, otbMonthly: round(otb / 12), estimate, tableYear };
}

/** Children under 18 in July of the year after the base year (the OCB's first month), from birth months like '2015-04'. */
export function childrenUnder18(children = [], baseYear) {
  const july = (Number(baseYear) + 1) * 12 + 6;
  return children.filter((c) => {
    const m = /^(\d{4})-(\d{2})$/.exec(String(c.birth || ''));
    if (!m) return false;
    const born = Number(m[1]) * 12 + Number(m[2]) - 1;
    return july - born < 18 * 12 && july >= born;
  }).length;
}
