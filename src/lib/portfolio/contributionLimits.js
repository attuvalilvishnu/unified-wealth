import { convertCurrency } from './calculator';
import { getContributionYear } from './contributions';

// CRA annual limits (CAD), from canada.ca "MP, DB, RRSP, DPSP and TFSA limits" (checked
// 2027-01-01, page dated 2026-12-01). Add each year's figure once the CRA announces it.
// https://www.canada.ca/en/revenue-agency/services/tax/registered-plans-administrators/pspa/mp-rrsp-dpsp-tfsa-limits-ympe.html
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
  2027: 7500,
};

export const RRSP_DOLLAR_LIMITS = {
  2020: 27230,
  2021: 27830,
  2022: 29210,
  2023: 30780,
  2024: 31560,
  2025: 32490,
  2026: 33810,
  2027: 35390,
  2028: 36390,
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

/** Whether the CRA has announced the TFSA limit for `year` (it is in the table). */
export function isTfsaLimitAnnounced(year) {
  return TFSA_ANNUAL_LIMITS[Number(year)] != null;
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
 * TFSA room left over into `year`, from the latest earlier year with a CRA figure: that room, less
 * what went in, plus what came out (a withdrawal is room again the next year), and each year
 * between gives its own limit the same way. Null when no earlier year has a CRA figure.
 * `toCad` turns the contribution figures (in the display currency) back into CAD.
 */
function tfsaCarryForward(overrides, year, group, toCad) {
  const known = Object.keys(overrides || {})
    .map(Number)
    .filter((y) => y < year && Number.isFinite(pickOverride(overrides, y, 'TFSA')))
    .sort((a, b) => b - a);
  if (known.length === 0) return null;
  const fromYear = known[0];
  let left = pickOverride(overrides, fromYear, 'TFSA');
  let lastWithdrawals = 0;
  for (let y = fromYear; y < year; y += 1) {
    if (y > fromYear) left += getTfsaAnnualLimit(y);
    const entry = group?.byYearMap?.[String(y)];
    left -= toCad(Number(entry?.contributions || 0));
    const withdrawn = toCad(Number(entry?.withdrawals || 0));
    // Last year's withdrawals come back on January 1: kept apart from last year's closing room
    if (y === year - 1) lastWithdrawals = withdrawn;
    else left += withdrawn;
  }
  const closingCad = Math.max(0, left);
  return { fromYear, closingCad, withdrawalsBackCad: lastWithdrawals, leftCad: closingCad + lastWithdrawals };
}

/** 'unknown' without a figure, then 'ok', 'low' (10% or less left), 'full' or 'over'. */
export function getRoomStatus(room) {
  if (room?.limit == null) return 'unknown';
  if (room.overContributed >= 0.01) return 'over';
  if (room.remaining < 0.01) return 'full';
  return room.remaining <= room.limit * 0.1 ? 'low' : 'ok';
}

/**
 * Computes current-year contribution room for TFSA, FHSA, RRSP and RESP.
 * `contributions` is the output of buildRegisteredContributions (already in targetCurrency).
 * A CRA document gives the room. Until then TFSA and FHSA use an estimate (`isEstimate`).
 * RRSP stays null, since the published maximum can be far above the real room.
 * `overrides` maps year -> account type -> personal CRA room (CAD), e.g. { '2026': { RRSP: 21400 } }.
 * `rrspPaidForSpouse` (CAD): what the member paid into their spouse's spousal RRSP for the RRSP
 * year, which uses the member's room (leave the spousal RRSPs in the member's own name out of
 * `contributions`: those use the spouse's).
 */
export function buildContributionRoom({
  contributions,
  today = new Date(),
  overrides = {},
  fxRate = null,
  targetCurrency = 'CAD',
  rrspPaidForSpouse = 0,
} = {}) {
  const rate = fxRate?.rate ?? (typeof fxRate === 'number' ? fxRate : null);
  const currency = targetCurrency === 'USD' ? 'USD' : 'CAD';
  const toTarget = (cad) => convertCurrency(cad, 'CAD', currency, rate);
  const todayStr = today.toISOString().slice(0, 10);

  const groupFor = (type) => contributions?.byType?.find((g) => g.accountType === type) || null;
  const contributedIn = (group, year) => Number(group?.byYearMap?.[String(year)]?.contributions || 0);

  const roomFigures = (override, estimateCad, contributed, { canEstimate = true } = {}) => {
    const isPersonal = Number.isFinite(override);
    const limit = isPersonal ? toTarget(override) : canEstimate ? toTarget(estimateCad) : null;
    const known = limit != null;
    return {
      limit,
      estimatedLimit: toTarget(estimateCad),
      contributed,
      remaining: known ? Math.max(0, limit - contributed) : null,
      overContributed: known ? Math.max(0, contributed - limit) : 0,
      isPersonal,
      isEstimate: known && !isPersonal,
    };
  };

  const result = [];

  // TFSA
  {
    const year = Number(getContributionYear(todayStr, 'TFSA'));
    const group = groupFor('TFSA');
    const contributed = contributedIn(group, year);
    const annual = getTfsaAnnualLimit(year);
    const override = pickOverride(overrides, year, 'TFSA');
    // Worked out even when this year's CRA figure is in, to show beside it
    const carry = tfsaCarryForward(overrides, year, group, (amount) => convertCurrency(amount, currency, 'CAD', rate));
    // CRA room is in CAD: named so when the page shows USD
    const money = (cad) => `$${Math.round(cad).toLocaleString('en-CA')}${currency === 'USD' ? ' CAD' : ''}`;
    // A year the CRA has not announced yet uses the last announced limit, and says so
    const limitNote = isTfsaLimitAnnounced(year)
      ? ''
      : ` The CRA has not announced the ${year} limit yet, so this uses the latest one.`;
    let note;
    if (Number.isFinite(override)) note = 'Your CRA TFSA room for this year';
    else if (carry)
      note = `Estimate, not final: ${money(carry.closingCad)} room at the end of ${year - 1} (your ${carry.fromYear} CRA room, less what went in${carry.fromYear < year - 1 ? ', with the limits of the years since' : ''})${carry.withdrawalsBackCad > 0 ? ` + ${money(carry.withdrawalsBackCad)} taken out in ${year - 1}, which comes back this year` : ''} + the ${year} limit of ${money(annual)}. Final once you add your ${year} TFSA room from CRA My Account.${limitNote}`;
    else
      note = `Estimate, not final: the ${year} limit only, without unused room from earlier years. Add your CRA TFSA room (Paste CRA text) for the exact figure.${limitNote}`;
    result.push({
      accountType: 'TFSA',
      year,
      ...roomFigures(override, (carry?.leftCad || 0) + annual, contributed),
      annualLimit: toTarget(annual),
      carriedForward: carry ? toTarget(carry.leftCad) : 0,
      // Last year's closing room, to compare with this year's (null: no CRA figure to start from),
      // and last year's withdrawals, which are room again this year
      previousYearClosing: carry ? toTarget(carry.closingCad) : null,
      withdrawalsBack: carry ? toTarget(carry.withdrawalsBackCad) : 0,
      note,
    });
  }

  // RRSP (contribution year follows CRA first-60-days rule)
  {
    const year = Number(getContributionYear(todayStr, 'RRSP'));
    const group = groupFor('RRSP');
    const paidForSpouse = toTarget(Math.max(0, Number(rrspPaidForSpouse) || 0));
    const contributed = contributedIn(group, year) + paidForSpouse;
    const dollarLimit = getRrspDollarLimit(year);
    const override = pickOverride(overrides, year, "RRSP");
    result.push({
      accountType: 'RRSP',
      year,
      ...roomFigures(override, dollarLimit, contributed, { canEstimate: false }),
      paidForSpouse,
      note: Number.isFinite(override)
        ? `Your ${year} RRSP room from your Notice of Assessment`
        : `Upload your ${year - 1} Notice of Assessment to show your ${year} RRSP room.`,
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
    result.push({
      accountType: 'FHSA',
      year,
      ...roomFigures(override, computedCad, contributed),
      lifetimeRemaining: Math.max(0, toTarget(FHSA_LIFETIME_LIMIT) - lifetimeContributed),
      note: Number.isFinite(override)
        ? 'Your CRA FHSA participation room for this year'
        : `Estimate from your contributions. Upload your ${year - 1} Notice of Assessment for the exact ${year} figure · $40,000 lifetime.`,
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
