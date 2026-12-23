/**
 * The T1's Step 1 details for each tax year: name, date of birth, address and marital status are
 * saved with the account; the SIN only when the member agrees, else on this device for the
 * session. Checked the same way in the browser and on the server.
 */

export const MARITAL_STATUSES = [
  'Married',
  'Living common-law',
  'Widowed',
  'Divorced',
  'Separated',
  'Single',
];

export const PERSONAL_FIELDS = ['firstName', 'lastName', 'birthDate', 'street', 'city', 'provinceCode', 'postalCode', 'maritalStatus'];

const text = (value, max = 120) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The SIN as 9 digits, or '' when it is not one. */
export function cleanSin(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits.length === 9 ? digits : '';
}

/** A SIN passes the check-digit test CRA uses (Luhn). */
export function sinLooksValid(value) {
  const digits = cleanSin(value);
  if (!digits) return false;
  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    let d = Number(digits[i]) * (i % 2 === 1 ? 2 : 1);
    if (d > 9) d -= 9;
    sum += d;
  }
  return sum % 10 === 0;
}

/** "123 456 789" */
export const formatSin = (value) => {
  const digits = cleanSin(value);
  return digits ? `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}` : '';
};

/** Only the known fields, trimmed; unknown or malformed values are dropped. */
export function cleanPersonal(input = {}) {
  const out = {};
  for (const key of ['firstName', 'lastName', 'street', 'city']) {
    const value = text(input[key]);
    if (value) out[key] = value;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(input.birthDate || ''))) out.birthDate = input.birthDate;
  const province = text(input.provinceCode, 2).toUpperCase();
  if (/^[A-Z]{2}$/.test(province)) out.provinceCode = province;
  const postal = text(input.postalCode, 7).toUpperCase().replace(/\s/g, '');
  if (/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(postal)) out.postalCode = `${postal.slice(0, 3)} ${postal.slice(3)}`;
  if (MARITAL_STATUSES.includes(input.maritalStatus)) out.maritalStatus = input.maritalStatus;
  const sin = cleanSin(input.sin);
  if (sin) out.sin = sin;
  return out;
}

/** First name and last name from a display name, for a first fill of the form. */
export function namesFrom(displayName) {
  const parts = text(displayName).split(' ').filter(Boolean);
  if (parts.length === 0 || parts[0].includes('@')) return {};
  return parts.length === 1 ? { firstName: parts[0] } : { firstName: parts.slice(0, -1).join(' '), lastName: parts.at(-1) };
}

const SESSION_KEY = (year) => `uw_t1_sin_${year}`;

/** The SIN kept on this device for the session, for one year. */
export function sessionSin(year) {
  try {
    return cleanSin(sessionStorage.getItem(SESSION_KEY(year)));
  } catch {
    return '';
  }
}

export function keepSessionSin(year, sin) {
  try {
    if (cleanSin(sin)) sessionStorage.setItem(SESSION_KEY(year), cleanSin(sin));
    else sessionStorage.removeItem(SESSION_KEY(year));
  } catch {
    // Private mode: it lasts only while the window is open.
  }
}
