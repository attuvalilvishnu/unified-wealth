/**
 * Rental income (Form T776, line 12600) and self-employment income (Form T2125, lines 13500 to
 * 14300), kept as one object in the year's draft, as the investments are. All rental properties
 * together, and all of one kind of business together.
 *
 * Rental: CRA, "Rental income" and the T4036 guide:
 * https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/rental-income.html
 * - Net rental income is gross rents less the current expenses, then your share as a co-owner.
 * - Capital cost allowance (CCA) can't make or increase a rental loss.
 *
 * Self-employment: CRA guide T4002 and Form T2125:
 * https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/t4002.html
 * - Business-use-of-home expenses can't make or increase a loss: what is left over carries to
 *   next year.
 * - T4A box 020 (self-employed commissions) is gross commission income.
 */

/** [key, label, where it comes from] in the order the page shows them. */
export const BUSINESS_FIELDS = [
  ['rentGross', 'Gross rents', 'T776, line 8299'],
  ['rentInterest', 'Mortgage interest', 'T776, line 8710'],
  ['rentPropertyTax', 'Property taxes', 'T776, line 9180'],
  ['rentInsurance', 'Insurance', 'T776, line 8690'],
  ['rentRepairs', 'Repairs and maintenance', 'T776, line 8960'],
  ['rentUtilities', 'Utilities', 'T776, line 9220'],
  ['rentOtherExpenses', 'Other expenses', 'Management, fees, advertising'],
  ['rentSharePct', 'Your share (%)', 'T776, co-owners'],
  ['rentCca', 'Capital cost allowance', 'T776, line 9936'],
  ['seGross', 'Gross income', 'T2125, line 8299'],
  ['seExpenses', 'Business expenses', 'T2125, line 9368, less home'],
  ['seCca', 'Capital cost allowance', 'T2125, line 9936'],
  ['seHomeOffice', 'Business use of home', 'T2125, line 9945'],
];

/** The fields in small groups, for the page: [title, keys]. */
export const BUSINESS_GROUPS = [
  [
    'Rental income',
    ['rentGross', 'rentInterest', 'rentPropertyTax', 'rentInsurance', 'rentRepairs', 'rentUtilities', 'rentOtherExpenses', 'rentSharePct', 'rentCca'],
  ],
  ['Self-employment', ['seGross', 'seExpenses', 'seCca', 'seHomeOffice']],
];

/** A short line under a field, where its label needs one. */
export const BUSINESS_HINTS = {
  rentGross: 'All your rental properties together, before expenses. The rental part only, if you live there too.',
  rentInterest: 'Interest only, not the part of the payment that pays down the mortgage.',
  rentRepairs: 'Current repairs. An improvement that lasts (a new roof) is capital: it goes in CCA.',
  rentSharePct: 'Leave blank for 100%, unless you own the property with someone else.',
  rentCca: 'From the CCA schedule on your T776. It cannot make a rental loss: what would is left out.',
  seGross: 'Sales, fees or commissions, before expenses. Include T4A box 020 commissions.',
  seExpenses: 'Supplies, advertising, phone, vehicle, professional fees and the like: all but the home.',
  seHomeOffice: 'The business part of rent, heat, power and the like. It cannot make a loss: the rest carries to next year.',
};

/** The kind of business: which T1 lines its gross and net go on. */
export const BUSINESS_KINDS = [
  ['business', 'Business', '13499', '13500'],
  ['professional', 'Professional', '13699', '13700'],
  ['commission', 'Commission', '13899', '13900'],
];

const keys = BUSINESS_FIELDS.map(([key]) => key);

/** The saved object, with every amount as text, and `seKind`. Your share starts blank: 100%. */
export function readBusiness(saved) {
  const source = saved && typeof saved === 'object' ? saved : {};
  return {
    ...Object.fromEntries(
      keys.map((key) => [
        key,
        source[key] === undefined || source[key] === null ? (key === 'rentSharePct' ? '' : '0') : String(source[key]),
      ])
    ),
    seKind: BUSINESS_KINDS.some(([kind]) => kind === source.seKind) ? source.seKind : 'business',
    // Part of it earned at a permanent establishment outside the province of residence: Form
    // T2203 then, instead of Form 428
    otherJurisdictions: source.otherJurisdictions === true,
  };
}

const num = (value) => Math.max(0, Number(value) || 0);

/** Net rental income (line 12600) and what makes it, from the saved fields. */
export function rentalIncomeOf(business) {
  const b = business || {};
  const gross = num(b.rentGross);
  const expenses = ['rentInterest', 'rentPropertyTax', 'rentInsurance', 'rentRepairs', 'rentUtilities', 'rentOtherExpenses']
    .map((key) => num(b[key]))
    .reduce((sum, value) => sum + value, 0);
  const sharePct = b.rentSharePct === undefined || b.rentSharePct === '' ? 100 : Math.min(100, num(b.rentSharePct));
  const beforeCca = (gross - expenses) * (sharePct / 100);
  const cca = Math.min(num(b.rentCca), Math.max(0, beforeCca));
  return { gross, expenses, sharePct, beforeCca, cca, net: beforeCca - cca };
}

/** Net self-employment income and what makes it, from the saved fields. */
export function selfEmploymentOf(business) {
  const b = business || {};
  const gross = num(b.seGross);
  const beforeHome = gross - num(b.seExpenses) - num(b.seCca);
  const homeOffice = Math.min(num(b.seHomeOffice), Math.max(0, beforeHome));
  const kind = BUSINESS_KINDS.find(([k]) => k === b.seKind) || BUSINESS_KINDS[0];
  return {
    kind: kind[0],
    grossLine: kind[2],
    netLine: kind[3],
    gross,
    homeOffice,
    homeOfficeCarried: num(b.seHomeOffice) - homeOffice,
    net: beforeHome - homeOffice,
  };
}

/** What calculateCanadianTax takes. */
export function businessNumbers(business) {
  const rental = rentalIncomeOf(business);
  const se = selfEmploymentOf(business);
  return {
    rentalGross: rental.gross,
    rentalIncome: rental.net,
    selfEmploymentGross: se.gross,
    selfEmploymentIncome: se.net,
    selfEmploymentKind: se.kind,
    otherJurisdictions: Boolean(business?.otherJurisdictions) && se.gross > 0,
  };
}

/** Whether any amount is entered. */
export const hasBusinessIncome = (business) => {
  const b = business || {};
  return keys.filter((key) => key !== 'rentSharePct').some((key) => num(b[key]) > 0);
};
