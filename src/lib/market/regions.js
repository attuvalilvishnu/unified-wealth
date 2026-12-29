/**
 * Where a company is, as a country and a region, for grouping a fund's holdings.
 */

// Two-letter country codes (SEC filings give these) as the names iShares uses
const CODES = {
  US: 'United States',
  CA: 'Canada',
  GB: 'United Kingdom',
  IE: 'Ireland',
  NL: 'Netherlands',
  CH: 'Switzerland',
  DE: 'Germany',
  FR: 'France',
  JP: 'Japan',
  TW: 'Taiwan',
  KR: 'Korea (South)',
  CN: 'China',
  HK: 'Hong Kong',
  IN: 'India',
  AU: 'Australia',
  SG: 'Singapore',
  IL: 'Israel',
  BM: 'Bermuda',
  KY: 'Cayman Islands',
  JE: 'Jersey',
  LR: 'Liberia',
  PA: 'Panama',
  UY: 'Uruguay',
  AR: 'Argentina',
  BR: 'Brazil',
  MX: 'Mexico',
  SE: 'Sweden',
  DK: 'Denmark',
  NO: 'Norway',
  FI: 'Finland',
  ES: 'Spain',
  IT: 'Italy',
  BE: 'Belgium',
  LU: 'Luxembourg',
  PR: 'Puerto Rico',
};

// The regions the app shows a fund's mix in. Emerging markets are MSCI's list of them.
const REGIONS = {
  'United States': ['United States', 'Puerto Rico'],
  Canada: ['Canada'],
  'Europe & UK': [
    'United Kingdom',
    'Ireland',
    'Netherlands',
    'Switzerland',
    'Germany',
    'France',
    'Sweden',
    'Denmark',
    'Norway',
    'Finland',
    'Spain',
    'Italy',
    'Belgium',
    'Austria',
    'Portugal',
    'Luxembourg',
    'Jersey',
    'European Union',
  ],
  'Asia-Pacific & Japan': ['Japan', 'Australia', 'Hong Kong', 'Singapore', 'New Zealand', 'Israel'],
  'Emerging Markets': [
    'China',
    'Taiwan',
    'Korea (South)',
    'India',
    'Brazil',
    'Saudi Arabia',
    'South Africa',
    'Mexico',
    'United Arab Emirates',
    'Indonesia',
    'Malaysia',
    'Thailand',
    'Poland',
    'Qatar',
    'Kuwait',
    'Turkey',
    'Philippines',
    'Greece',
    'Chile',
    'Peru',
    'Hungary',
    'Colombia',
    'Czech Republic',
    'Egypt',
  ],
};

const REGION_OF = new Map();
for (const [region, list] of Object.entries(REGIONS)) {
  for (const country of Array.isArray(list) ? list : [list]) REGION_OF.set(country, region);
}

/** A country name from a name or a two-letter code; null when not known. */
export function countryName(value) {
  const text = String(value || '').trim();
  if (!text || text === '-') return null;
  if (/^[A-Z]{2}$/.test(text)) return CODES[text] || null;
  return text;
}

/** The region a country is in ("Other" for islands and places not listed). */
export function regionOf(country) {
  const name = countryName(country);
  if (!name) return null;
  return REGION_OF.get(name) || 'Other';
}
