/**
 * Blank CRA forms that someone fills in by hand: the employer's T2200, the doctor's part of T2201,
 * and the T778 and T1-M that go with a paper return. Nothing is kept here: each time, the browser
 * reads the form's page on canada.ca and downloads the newest fillable PDF it lists, so the form is
 * always CRA's latest. canada.ca allows these reads from any site (access-control-allow-origin: *).
 *
 * Form pages: https://www.canada.ca/en/revenue-agency/services/forms-publications/forms/<code>.html
 * Their PDFs: https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/<code>/<code>-fill-<yy>e.pdf
 */

export const BLANK_FORMS = {
  T2200: {
    code: 't2200',
    name: 'Declaration of Conditions of Employment',
    yearly: true,
    who: 'Your employer fills it in and signs it. Keep it: you don’t send it with the return.',
  },
  T2201: {
    code: 't2201',
    name: 'Disability Tax Credit Certificate',
    // Revised only now and then (the newest is not always this year's)
    yearly: false,
    who: 'You fill in Part A; a medical practitioner certifies Part B. Send it to CRA, which approves it by letter.',
  },
  T778: {
    code: 't778',
    name: 'Child Care Expenses Deduction',
    yearly: true,
    who: 'You fill it in from the receipts, and attach it to a paper return.',
  },
  'T1-M': {
    code: 't1-m',
    name: 'Moving Expenses Deduction',
    yearly: true,
    who: 'You fill it in from the receipts, and attach it to a paper return.',
  },
};

const SITE = 'https://www.canada.ca';

/** The form's page on canada.ca, which lists every version of it. */
export const blankFormPage = (form) => `${SITE}/en/revenue-agency/services/forms-publications/forms/${BLANK_FORMS[form].code}.html`;

/**
 * From a form page's HTML, the fillable PDF to use: for a yearly form the tax year's version, or
 * the newest one before it while that year's isn't out yet (else the newest of all); for the others
 * the newest. Returns `{ url, year }`, or null when the page lists none.
 */
export function pickBlankForm(html, form, taxYear) {
  const { code, yearly } = BLANK_FORMS[form];
  const escaped = code.replace(/[-]/g, '\\-');
  const pattern = new RegExp(`/content/dam/cra-arc/formspubs/pbg/${escaped}/${escaped}-fill-(\\d{2})e\\.pdf`, 'g');
  const found = new Map();
  for (const match of String(html).matchAll(pattern)) found.set(2000 + Number(match[1]), `${SITE}${match[0]}`);
  if (!found.size) return null;
  const years = [...found.keys()].sort((a, b) => b - a);
  const year = yearly ? (years.find((y) => y <= Number(taxYear)) ?? years[0]) : years[0];
  return { url: found.get(year), year };
}

/**
 * Downloads the form now from canada.ca (never from a cache). Returns
 * `{ bytes, year, url, page, fileName }`; throws with a readable message when canada.ca can't be reached.
 */
export async function fetchBlankForm(form, taxYear, fetcher = fetch) {
  const page = blankFormPage(form);
  const listing = await fetcher(page, { cache: 'no-store' });
  if (!listing.ok) throw new Error(`canada.ca didn’t return the ${form} page (${listing.status}).`);
  const picked = pickBlankForm(await listing.text(), form, taxYear);
  if (!picked) throw new Error(`canada.ca’s ${form} page doesn’t list a fillable PDF.`);
  const response = await fetcher(picked.url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`canada.ca didn’t return ${form} (${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  return {
    bytes,
    year: picked.year,
    url: picked.url,
    page,
    fileName: `${form}-${picked.year}-CRA.pdf`,
  };
}
