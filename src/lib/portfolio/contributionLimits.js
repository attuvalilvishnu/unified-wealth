import { convertCurrency } from './calculator';
import { getContributionYear } from './contributions';

// CRA annual limits (CAD). Update yearly when CRA announces indexed amounts.
export const TFSA_ANNUAL_LIMITS = {
  2009: 5000,
  2010: 5000,
  2011: 5000,
  2012: 5000,
  2013: 5500,
  2014: 5500,
  2015: 10000,
  2016: 5500,
  2017: 5500,
  2018: 5500,
  2019: 6000,
  2020: 6000,
  2021: 6000,
  2022: 6000,
  2023: 6500,
  2024: 7000,
  2025: 7000,
  2026: 7000,
};

export const RRSP_DOLLAR_LIMITS = {
  2020: 27230,
  2021: 27830,
  2022: 29210,
  2023: 30780,
  2024: 31560,
  2025: 32490,
  2026: 33810,
};

export const FHSA_ANNUAL_LIMIT = 8000;
export const FHSA_CARRYFORWARD_MAX = 8000;
export const FHSA_LIFETIME_LIMIT = 40000;
export const FHSA_FIRST_YEAR = 2023;

export const RESP_LIFETIME_LIMIT = 50000;
export const RESP_CESG_OPTIMAL_ANNUAL = 2500;

export const ROOM_OVERRIDES_STORAGE_KEY = 'uw_contribution_room_overrides';

function latestKnown(table, year) {
  const yr = Number(year);
  if (table[yr] != null) return table[yr];
  const years = Object.keys(table)
    .map(Number)
    .filter((y) => y <= yr)
    .sort((a, b) => b - a);
  return years.length > 0 ? table[years[0]] : null;
}

export function getTfsaAnnualLimit(year) {
  return latestKnown(TFSA_ANNUAL_LIMITS, year) ?? 7000;
}

export function getRrspDollarLimit(year) {
  return latestKnown(RRSP_DOLLAR_LIMITS, year) ?? 33810;
}

// --- Personal CRA room overrides (localStorage, keyed by year then account type) ---
const EMPTY_OVERRIDES = {};
let cachedOverridesRaw = null;
let cachedOverrides = EMPTY_OVERRIDES;

export function getRoomOverridesSnapshot() {
  if (typeof window === 'undefined') return EMPTY_OVERRIDES;
  try {
    const raw = window.localStorage.getItem(ROOM_OVERRIDES_STORAGE_KEY);
    if (!raw) {
      cachedOverridesRaw = null;
      cachedOverrides = EMPTY_OVERRIDES;
      return EMPTY_OVERRIDES;
    }
    if (raw === cachedOverridesRaw) return cachedOverrides;
    const parsed = JSON.parse(raw);
    cachedOverridesRaw = raw;
    cachedOverrides = parsed && typeof parsed === 'object' ? parsed : EMPTY_OVERRIDES;
    return cachedOverrides;
  } catch {
    return EMPTY_OVERRIDES;
  }
}

export function getRoomOverridesServerSnapshot() {
  return EMPTY_OVERRIDES;
}

export function subscribeRoomOverrides(callback) {
  if (typeof window === 'undefined') return () => {};
  const handler = () => callback();
  window.addEventListener('storage', handler);
  window.addEventListener('uw-room-overrides-changed', handler);
  return () => {
    window.removeEventListener('storage', handler);
    window.removeEventListener('uw-room-overrides-changed', handler);
  };
}

function hasAnyOverrides(obj) {
  if (!obj || typeof obj !== 'object') return false;
  return Object.values(obj).some(
    (yearMap) => yearMap && typeof yearMap === 'object' && Object.keys(yearMap).length > 0
  );
}

export function hydrateRoomOverridesFromServer(serverOverrides) {
  if (typeof window === 'undefined') return { needsUpload: null };
  const local = getRoomOverridesSnapshot();
  if (hasAnyOverrides(serverOverrides)) {
    try {
      const serialized = JSON.stringify(serverOverrides);
      if (serialized !== cachedOverridesRaw) {
        window.localStorage.setItem(ROOM_OVERRIDES_STORAGE_KEY, serialized);
        cachedOverridesRaw = serialized;
        cachedOverrides = serverOverrides;
        window.dispatchEvent(new Event('uw-room-overrides-changed'));
      }
    } catch {
      // ignore storage errors
    }
    return { needsUpload: null };
  }

  if (hasAnyOverrides(local)) {
    return { needsUpload: local };
  }
  return { needsUpload: null };
}

export function setRoomOverride(year, accountType, amount) {
  if (typeof window === 'undefined') return;
  const current = getRoomOverridesSnapshot();
  const yrKey = String(year);
  const nextYear = { ...(current[yrKey] || {}) };
  if (amount == null || !Number.isFinite(Number(amount))) {
    delete nextYear[accountType];
  } else {
    nextYear[accountType] = Math.max(0, Number(amount));
  }
  const next = { ...current };
  if (Object.keys(nextYear).length === 0) {
    delete next[yrKey];
  } else {
    next[yrKey] = nextYear;
  }
  try {
    const serialized = JSON.stringify(next);
    window.localStorage.setItem(ROOM_OVERRIDES_STORAGE_KEY, serialized);
    cachedOverridesRaw = serialized;
    cachedOverrides = next;
    window.dispatchEvent(new Event('uw-room-overrides-changed'));
  } catch {
    // ignore storage errors
  }

  // Persist to Supabase profile so overrides sync across localhost, Vercel, and devices
  if (typeof fetch === 'function') {
    fetch('/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ craRoomOverrides: next }),
    }).catch(() => {});
  }
}

function pickOverride(overrides, year, accountType) {
  const val = overrides?.[String(year)]?.[accountType];
  return Number.isFinite(Number(val)) && val !== null && val !== '' ? Number(val) : null;
}

/**
 * Computes current-year contribution room for TFSA, FHSA, RRSP and RESP.
 * `contributions` is the output of buildRegisteredContributions (already in targetCurrency).
 * `overrides` maps year -> account type -> personal CRA room (CAD), e.g. { '2026': { RRSP: 21400 } }.
 */
export function buildContributionRoom({
  contributions,
  today = new Date(),
  overrides = {},
  fxRate = null,
  targetCurrency = 'CAD',
} = {}) {
  const rate = fxRate?.rate ?? (typeof fxRate === 'number' ? fxRate : null);
  const currency = targetCurrency === 'USD' ? 'USD' : 'CAD';
  const toTarget = (cad) => convertCurrency(cad, 'CAD', currency, rate);
  const todayStr = today.toISOString().slice(0, 10);

  const groupFor = (type) => contributions?.byType?.find((g) => g.accountType === type) || null;
  const contributedIn = (group, year) => Number(group?.byYearMap?.[String(year)]?.contributions || 0);

  const result = [];

  // TFSA
  {
    const year = Number(getContributionYear(todayStr, 'TFSA'));
    const group = groupFor('TFSA');
    const contributed = contributedIn(group, year);
    const annual = getTfsaAnnualLimit(year);
    const override = pickOverride(overrides, year, "TFSA");
    const limitCad = Number.isFinite(override) ? override : annual;
    const limit = toTarget(limitCad);
    result.push({
      accountType: 'TFSA',
      year,
      limit,
      contributed,
      remaining: Math.max(0, limit - contributed),
      overContributed: Math.max(0, contributed - limit),
      isPersonal: Number.isFinite(override),
      note: Number.isFinite(override)
        ? 'Your CRA TFSA room for this year'
        : `${year} annual limit. Unused room from prior years & last year's withdrawals add to this — set your CRA room for an exact figure.`,
    });
  }

  // RRSP (contribution year follows CRA first-60-days rule)
  {
    const year = Number(getContributionYear(todayStr, 'RRSP'));
    const group = groupFor('RRSP');
    const contributed = contributedIn(group, year);
    const dollarLimit = getRrspDollarLimit(year);
    const override = pickOverride(overrides, year, "RRSP");
    const limitCad = Number.isFinite(override) ? override : dollarLimit;
    const limit = toTarget(limitCad);
    result.push({
      accountType: 'RRSP',
      year,
      limit,
      contributed,
      remaining: Math.max(0, limit - contributed),
      overContributed: Math.max(0, contributed - limit),
      isPersonal: Number.isFinite(override),
      note: Number.isFinite(override)
        ? `Your ${year} RRSP deduction limit (from your Notice of Assessment)`
        : `${year} CRA maximum. Your real limit is 18% of last year's earned income + unused room — enter it from your NOA.`,
    });
  }

  // FHSA ($8,000/yr + up to $8,000 carry-forward, $40,000 lifetime)
  {
    const year = Number(getContributionYear(todayStr, 'FHSA'));
    const group = groupFor('FHSA');
    const contributed = contributedIn(group, year);
    const lifetimeContributed = Number(group?.totalContributions || 0);
    const priorContributed = Math.max(0, lifetimeContributed - contributed);

    const yearsWithData = (group?.byYear || [])
      .map((y) => Number(y.year))
      .filter((y) => Number.isFinite(y) && y >= FHSA_FIRST_YEAR);
    const earliestDateYear = group?.earliestDate ? Number(String(group.earliestDate).slice(0, 4)) : null;
    const candidates = [...yearsWithData, earliestDateYear].filter(
      (y) => Number.isFinite(y) && y >= FHSA_FIRST_YEAR
    );
    const openedYear = candidates.length > 0 ? Math.min(...candidates) : year;

    const priorYears = Math.max(0, year - openedYear);
    const priorAccruedCad = priorYears * FHSA_ANNUAL_LIMIT;
    const priorContributedCad = convertCurrency(priorContributed, currency, 'CAD', rate);
    const carryCad = Math.min(
      FHSA_CARRYFORWARD_MAX,
      Math.max(0, priorAccruedCad - priorContributedCad)
    );
    const lifetimeLeftCad = Math.max(
      0,
      FHSA_LIFETIME_LIMIT - priorContributedCad
    );
    const computedCad = Math.min(FHSA_ANNUAL_LIMIT + carryCad, lifetimeLeftCad);

    const override = pickOverride(overrides, year, "FHSA");
    const limitCad = Number.isFinite(override) ? override : computedCad;
    const limit = toTarget(limitCad);
    result.push({
      accountType: 'FHSA',
      year,
      limit,
      contributed,
      remaining: Math.max(0, limit - contributed),
      overContributed: Math.max(0, contributed - limit),
      isPersonal: Number.isFinite(override),
      lifetimeRemaining: Math.max(0, toTarget(FHSA_LIFETIME_LIMIT) - lifetimeContributed),
      note: Number.isFinite(override)
        ? 'Your CRA FHSA participation room for this year'
        : `$8,000/yr${carryCad > 0 ? ` + ${Math.round(carryCad).toLocaleString('en-CA')} carried forward` : ''} · $40,000 lifetime.`,
    });
  }

  // RESP ($50,000 lifetime per beneficiary; $2,500/yr earns the full $500 CESG)
  {
    const year = Number(getContributionYear(todayStr, 'RESP'));
    const group = groupFor('RESP');
    const contributed = contributedIn(group, year);
    const lifetimeContributed = Number(group?.totalContributions || 0);
    const override = pickOverride(overrides, year, "RESP");
    const grantTarget = toTarget(
      Number.isFinite(override) ? override : RESP_CESG_OPTIMAL_ANNUAL
    );
    result.push({
      accountType: 'RESP',
      year,
      limit: grantTarget,
      contributed,
      remaining: Math.max(0, grantTarget - contributed),
      overContributed: 0,
      isPersonal: Number.isFinite(override),
      lifetimeRemaining: Math.max(0, toTarget(RESP_LIFETIME_LIMIT) - lifetimeContributed),
      note: 'No annual limit. $2,500/yr earns the full $500 CESG grant · $50,000 lifetime per child.',
    });
  }

  return result;
}
