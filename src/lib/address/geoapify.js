/**
 * Canadian address suggestions from Geoapify's autocomplete, asked from the server so the key
 * stays there and the browser never talks to Geoapify. Only the text typed is sent.
 */

const ENDPOINT = 'https://api.geoapify.com/v1/geocode/autocomplete';
const PROVINCE_CODES = new Set(['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT']);

export const addressLookupConfigured = () => Boolean(process.env.GEOAPIFY_API_KEY);

const postal = (value) => {
  const code = String(value || '').toUpperCase().replace(/\s/g, '');
  return /^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(code) ? `${code.slice(0, 3)} ${code.slice(3)}` : '';
};

/** One result as the form's fields: street, city, province code and postal code. */
export function toAddress(item = {}) {
  const street = [item.housenumber, item.street].filter(Boolean).join(' ') || item.address_line1 || '';
  const provinceCode = String(item.state_code || '').toUpperCase();
  return {
    label: item.formatted || [street, item.city, provinceCode, item.postcode].filter(Boolean).join(', '),
    street,
    city: item.city || item.town || item.village || '',
    provinceCode: PROVINCE_CODES.has(provinceCode) ? provinceCode : '',
    postalCode: postal(item.postcode),
  };
}

/** Up to 5 suggestions for the text, in Canada; [] when the lookup is off or the text is short. */
export async function suggestAddresses(text, { fetchImpl = fetch, timeoutMs = 4000 } = {}) {
  const key = process.env.GEOAPIFY_API_KEY;
  const query = String(text || '').trim().slice(0, 120);
  if (!key || query.length < 3) return [];
  const url = new URL(ENDPOINT);
  url.search = new URLSearchParams({
    text: query,
    filter: 'countrycode:ca',
    lang: 'en',
    limit: '5',
    format: 'json',
    apiKey: key,
  }).toString();
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
  if (!res.ok) throw new Error(`Address lookup failed (${res.status})`);
  const data = await res.json();
  const seen = new Set();
  return (data?.results || [])
    .map(toAddress)
    .filter((item) => item.street && !seen.has(item.label) && seen.add(item.label));
}
