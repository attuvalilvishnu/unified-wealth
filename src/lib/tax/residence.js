/**
 * Part-year residents, as page 1 of the T1 asks: the date of entry into Canada and the date of
 * departure, in the year, and whether the Canadian income of the rest of the year was 90% or more
 * of its net world income (then the credits are claimed in full).
 * https://www.canada.ca/en/revenue-agency/services/tax/international-non-residents/individuals-leaving-entering-canada-non-residents/federal-non-refundable-tax-credits-newcomers-emigrants.html
 */
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The saved answers, cleaned. */
export function readResidence(saved) {
  const source = saved && typeof saved === 'object' ? saved : {};
  return {
    enteredOn: DATE.test(String(source.enteredOn || '')) ? source.enteredOn : '',
    leftOn: DATE.test(String(source.leftOn || '')) ? source.leftOn : '',
    mostlyCanadian: source.mostlyCanadian === true,
  };
}

/** What the tax engine takes: only the dates in the year count. */
export function residenceNumbers(residence, taxYear) {
  const r = readResidence(residence);
  const inYear = (date) => (date && date.startsWith(`${taxYear}-`) ? date : '');
  return {
    enteredCanadaOn: inYear(r.enteredOn),
    leftCanadaOn: inYear(r.leftOn),
    nonResidentIncomeMostlyCanadian: r.mostlyCanadian,
  };
}

/** A problem with the dates, or null. */
export function residenceProblem(residence, taxYear) {
  const r = readResidence(residence);
  for (const [date, what] of [[r.enteredOn, 'entry'], [r.leftOn, 'departure']]) {
    if (date && !date.startsWith(`${taxYear}-`)) return `The date of ${what} isn't in ${taxYear}: leave it blank unless it was in ${taxYear}.`;
  }
  if (r.enteredOn && r.leftOn && r.leftOn < r.enteredOn) return 'The date of departure is before the date of entry.';
  return null;
}
