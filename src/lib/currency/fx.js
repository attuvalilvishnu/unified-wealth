import { createAdminClient } from '@/lib/supabase/admin';

const BOC_VALET_URL =
  'https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=1';
const FRANKFURTER_URL = 'https://api.frankfurter.app/latest?from=USD&to=CAD';

function todayUtcDate() {
  return new Date().toISOString().slice(0, 10);
}

function isOlderThanDays(dateStr, days) {
  if (!dateStr) return true;
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return true;
  const ageMs = Date.now() - parsed.getTime();
  return ageMs > days * 24 * 60 * 60 * 1000;
}

/**
 * Fetches live USD -> CAD rate from Bank of Canada Valet API, falling back to Frankfurter.
 * Never throws; returns null when all external providers are unreachable.
 */
export async function fetchLiveUsdToCadRate({ fetchImpl = fetch, timeoutMs = 4000 } = {}) {
  const fetchWithTimeout = async (url) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
    } finally {
      clearTimeout(timer);
    }
  };

  // 1. Primary: Bank of Canada Valet API (no API key required)
  try {
    const res = await fetchWithTimeout(BOC_VALET_URL);
    if (res?.ok) {
      const json = await res.json();
      const obs = Array.isArray(json?.observations) ? json.observations[0] : null;
      const rawVal = obs?.FXUSDCAD?.v;
      const rate = Number(rawVal);
      if (Number.isFinite(rate) && rate > 0) {
        const rateDate = typeof obs?.d === 'string' ? obs.d : todayUtcDate();
        return {
          baseCurrency: 'USD',
          targetCurrency: 'CAD',
          rate,
          source: 'Bank of Canada',
          rateDate,
          recordedAt: new Date().toISOString(),
          stale: false,
          unavailable: false,
        };
      }
    }
  } catch {
    // Fall through to secondary provider
  }

  // 2. Fallback: Frankfurter (ECB reference rate)
  try {
    const res = await fetchWithTimeout(FRANKFURTER_URL);
    if (res?.ok) {
      const json = await res.json();
      const rate = Number(json?.rates?.CAD);
      if (Number.isFinite(rate) && rate > 0) {
        const rateDate = typeof json?.date === 'string' ? json.date : todayUtcDate();
        return {
          baseCurrency: 'USD',
          targetCurrency: 'CAD',
          rate,
          source: 'Frankfurter (ECB)',
          rateDate,
          recordedAt: new Date().toISOString(),
          stale: false,
          unavailable: false,
        };
      }
    }
  } catch {
    // Graceful fallback handled by caller
  }

  return null;
}

/**
 * Resolves the USD -> CAD exchange rate for portfolio calculations:
 * 1) Return today's cached rate from Supabase `fx_rates` if present.
 * 2) Fetch live rate from Bank of Canada / Frankfurter and persist via service role if available.
 * 3) Fall back to the most recent stored rate in `fx_rates` (flagged stale if > 3 days old).
 * 4) If nothing is available, return `{ rate: null, unavailable: true }` so UI handles it transparently.
 */
export async function getLatestUsdToCadRate({
  supabase = null,
  adminClient = createAdminClient(),
  fetchImpl = fetch,
} = {}) {
  const today = todayUtcDate();

  if (supabase) {
    const { data: todayRows } = await supabase
      .from('fx_rates')
      .select('base_currency, target_currency, exchange_rate, source, rate_date, recorded_at')
      .eq('base_currency', 'USD')
      .eq('target_currency', 'CAD')
      .eq('rate_date', today)
      .order('recorded_at', { ascending: false })
      .limit(1);

    const cachedToday = Array.isArray(todayRows) ? todayRows[0] : null;
    if (cachedToday && Number(cachedToday.exchange_rate) > 0) {
      return {
        baseCurrency: 'USD',
        targetCurrency: 'CAD',
        rate: Number(cachedToday.exchange_rate),
        source: cachedToday.source,
        rateDate: cachedToday.rate_date,
        recordedAt: cachedToday.recorded_at,
        stale: false,
        unavailable: false,
      };
    }
  }

  const live = await fetchLiveUsdToCadRate({ fetchImpl });
  if (live) {
    if (adminClient) {
      try {
        await adminClient.from('fx_rates').upsert(
          {
            base_currency: 'USD',
            target_currency: 'CAD',
            exchange_rate: live.rate,
            source: live.source,
            rate_date: live.rateDate,
            recorded_at: live.recordedAt,
          },
          { onConflict: 'base_currency,target_currency,rate_date,source' }
        );
      } catch {
        // Non-fatal: still return the live rate for this request
      }
    }
    return live;
  }

  if (supabase) {
    const { data: latestRows } = await supabase
      .from('fx_rates')
      .select('base_currency, target_currency, exchange_rate, source, rate_date, recorded_at')
      .eq('base_currency', 'USD')
      .eq('target_currency', 'CAD')
      .order('rate_date', { ascending: false })
      .limit(1);

    const latest = Array.isArray(latestRows) ? latestRows[0] : null;
    if (latest && Number(latest.exchange_rate) > 0) {
      return {
        baseCurrency: 'USD',
        targetCurrency: 'CAD',
        rate: Number(latest.exchange_rate),
        source: `${latest.source} (Cached)`,
        rateDate: latest.rate_date,
        recordedAt: latest.recorded_at,
        stale: isOlderThanDays(latest.rate_date, 3),
        unavailable: false,
      };
    }
  }

  return {
    baseCurrency: 'USD',
    targetCurrency: 'CAD',
    rate: null,
    source: 'Unavailable',
    rateDate: null,
    recordedAt: null,
    stale: true,
    unavailable: true,
  };
}

const historyCache = new Map();
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Bank of Canada daily USD/CAD rates from `start` to `end` (YYYY-MM-DD), as `{ day: rate }`.
 * The CRA asks for this rate on the day of each trade. Past years never change, so they are kept
 * in memory; the current year is kept for 6 hours. Never throws: `{}` when the bank can't be reached.
 */
export async function fetchUsdCadHistory(start, end, { fetchImpl = fetch, timeoutMs = 8000, now = Date.now() } = {}) {
  if (!ISO_DAY.test(start || '') || !ISO_DAY.test(end || '') || start > end) return {};
  const key = `${start}:${end}`;
  const cached = historyCache.get(key);
  if (cached && (cached.final || now - cached.at < 6 * 3600_000)) return cached.rates;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?start_date=${start}&end_date=${end}`;
    const res = await fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res?.ok) return {};
    const json = await res.json();
    const rates = {};
    for (const obs of Array.isArray(json?.observations) ? json.observations : []) {
      const rate = Number(obs?.FXUSDCAD?.v);
      if (typeof obs?.d === 'string' && rate > 0) rates[obs.d] = rate;
    }
    const final = end < new Date(now).toISOString().slice(0, 4);
    if (historyCache.size > 200) historyCache.clear();
    historyCache.set(key, { rates, at: now, final });
    return rates;
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

let monthEndCache = null;
// The noon rate ended on April 28, 2017; the daily average rate started on January 3, 2017.
const NOON_SERIES = 'IEXE0101';
const DAILY_SERIES = 'FXUSDCAD';
const DAILY_STARTS = '2017-01-03';

/**
 * Bank of Canada USD/CAD rates on the last market day of each month, as `{ 'YYYY-MM': rate }`:
 * the noon rate (series IEXE0101, which the bank's Valet service has from May 2007) before 2017, then the daily average rate (FXUSDCAD).
 * Kept for 6 hours. Never throws: `{}` when the bank can't be reached.
 * https://www.bankofcanada.ca/valet/observations/IEXE0101/json
 * https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json
 */
export async function fetchUsdCadMonthEnds({ fetchImpl = fetch, timeoutMs = 12000, now = Date.now() } = {}) {
  if (monthEndCache && now - monthEndCache.at < 6 * 3600_000) return monthEndCache.rates;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const series = async (name, start, end) => {
    const range = `start_date=${start}${end ? `&end_date=${end}` : ''}`;
    const res = await fetchImpl(`https://www.bankofcanada.ca/valet/observations/${name}/json?${range}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res?.ok) return [];
    const json = await res.json();
    return (Array.isArray(json?.observations) ? json.observations : [])
      .map((obs) => [obs?.d, Number(obs?.[name]?.v)])
      .filter(([d, rate]) => typeof d === 'string' && ISO_DAY.test(d) && rate > 0);
  };
  try {
    const [noon, daily] = await Promise.all([
      series(NOON_SERIES, '2007-05-01', '2016-12-31'),
      series(DAILY_SERIES, DAILY_STARTS),
    ]);
    const rates = {};
    // Oldest first, so each month keeps its last day's rate
    for (const [d, rate] of [...noon, ...daily].sort(([a], [b]) => a.localeCompare(b))) rates[d.slice(0, 7)] = rate;
    // Kept only whole: with the older rates missing (a failed call), US-dollar securities would
    // look back only to 2017 for the hours it is kept
    if (noon.length && daily.length) monthEndCache = { rates, at: now };
    return rates;
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}
