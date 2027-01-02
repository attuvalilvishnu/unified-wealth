import { checkedDividendYield } from './dividendFrequency';
import { dropSpikes } from './tradedHistory';
import { getInstrumentCatalogProfile, normalizeLookupSymbol } from './etfCatalog';

const CHART_TIMEOUT_MS = 5000;
const AUTH_TIMEOUT_MS = 4000;
const SUMMARY_TIMEOUT_MS = 4500;
const COINGECKO_TIMEOUT_MS = 4500;
const AUTH_TTL_MS = 20 * 60 * 1000;
const SYMBOL_CACHE_TTL_MS = 5 * 60 * 1000;
/**
 * A bar's open, high and low beside its close (for candlesticks), rounded like the close, and
 * its volume; each left out when Yahoo has none for the bar.
 */
function barExtras(quote, i) {
  const out = {};
  for (const key of ['open', 'high', 'low']) {
    const value = Number(quote?.[key]?.[i]);
    if (Number.isFinite(value) && value > 0) out[key] = Number(value.toFixed(4));
  }
  // Shares traded in the bar
  const volume = Number(quote?.volume?.[i]);
  if (Number.isFinite(volume) && volume >= 0) out.volume = Math.round(volume);
  return out;
}

// Raised when what a symbol's market data holds changes (the 30-minute week, the 4 PM close),
// so copies saved before are not served
const MARKET_DATA_VERSION = 11;
const MAX_SYMBOL_CACHE = 100;

const UA = 'Mozilla/5.0';

const YAHOO_SECTOR_LABELS = {
  technology: 'Information Technology',
  financial_services: 'Financials',
  healthcare: 'Health Care',
  consumer_cyclical: 'Consumer Discretionary',
  consumer_defensive: 'Consumer Staples',
  communication_services: 'Communication Services',
  industrials: 'Industrials',
  energy: 'Energy',
  basic_materials: 'Materials',
  utilities: 'Utilities',
  realestate: 'Real Estate',
};

const COINGECKO_IDS = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
};

let cachedAuth = null;
const symbolCache = new Map();

/** Yahoo gives times in seconds. */
function toIsoTime(seconds) {
  return Number(seconds) > 0 ? new Date(Number(seconds) * 1000).toISOString() : null;
}

export function clearInstrumentMarketCache() {
  cachedAuth = null;
  symbolCache.clear();
}

function rawNum(field) {
  if (field === null || field === undefined) return null;
  const candidate =
    typeof field === 'object' && 'raw' in field ? Number(field.raw) : Number(field);
  return Number.isFinite(candidate) ? candidate : null;
}

function formatCompactMoney(val, currency) {
  if (!Number.isFinite(val) || val <= 0) return null;
  const ccy = currency ? ` ${String(currency).toUpperCase()}` : '';
  if (val >= 1e12) {
    return `$${(val / 1e12).toFixed(2)}T${ccy}`;
  }
  if (val >= 1e9) {
    return `$${(val / 1e9).toFixed(1)}B${ccy}`;
  }
  if (val >= 1e6) {
    return `$${(val / 1e6).toFixed(1)}M${ccy}`;
  }
  return `$${Math.round(val).toLocaleString('en-CA')}${ccy}`;
}

function extractCookiesFromResponse(res) {
  const rawSetCookies =
    typeof res.headers?.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : res.headers?.get('set-cookie')
        ? [res.headers.get('set-cookie')]
        : [];

  const pairs = [];
  for (const headerVal of rawSetCookies) {
    if (!headerVal) continue;
    const firstPart = String(headerVal).split(';')[0]?.trim();
    if (firstPart && firstPart.includes('=')) {
      pairs.push(firstPart);
    }
  }
  return pairs.join('; ');
}

async function fetchYahooAuth(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedAuth && cachedAuth.expiresAt > now) {
    return { cookie: cachedAuth.cookie, crumb: cachedAuth.crumb };
  }

  const controllerA = new AbortController();
  const timerA = setTimeout(() => controllerA.abort(), AUTH_TIMEOUT_MS);
  let cookie = '';

  try {
    const resA = await fetch('https://fc.yahoo.com', {
      headers: { 'User-Agent': UA },
      redirect: 'manual',
      signal: controllerA.signal,
      cache: 'no-store',
    });
    cookie = extractCookiesFromResponse(resA);
  } catch {
    return null;
  } finally {
    clearTimeout(timerA);
  }

  if (!cookie) return null;

  const controllerB = new AbortController();
  const timerB = setTimeout(() => controllerB.abort(), AUTH_TIMEOUT_MS);

  try {
    const resB = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', {
      headers: {
        'User-Agent': UA,
        Cookie: cookie,
      },
      signal: controllerB.signal,
      cache: 'no-store',
    });
    if (!resB.ok) {
      return { cookie, crumb: null };
    }
    const crumb = (await resB.text()).trim();
    if (!crumb || crumb.includes('<')) {
      return { cookie, crumb: null };
    }

    cachedAuth = {
      cookie,
      crumb,
      expiresAt: Date.now() + AUTH_TTL_MS,
    };
    return { cookie, crumb };
  } catch {
    return { cookie, crumb: null };
  } finally {
    clearTimeout(timerB);
  }
}

/**
 * Normalizes a Yahoo Finance quoteSummary `result[0]` object into clean
 * ETF/equity fundamentals for HoldingDetailClient.
 */
export function parseYahooQuoteSummary(result, currencyFallback = 'USD') {
  if (!result || typeof result !== 'object') return null;

  const summaryDetail = result.summaryDetail || {};
  const fundProfile = result.fundProfile || {};
  const fees = fundProfile.feesExpensesInvestment || {};
  const topHoldingsMod = result.topHoldings || {};
  const assetProfile = result.assetProfile || {};
  const stats = result.defaultKeyStatistics || {};
  const priceMod = result.price || {};

  const currency =
    summaryDetail.currency || priceMod.currency || currencyFallback || null;

  // Expense Ratio (MER)
  const rawExpense =
    rawNum(fees.annualReportExpenseRatio) ??
    rawNum(stats.annualReportExpenseRatio) ??
    rawNum(summaryDetail.expenseRatio);
  const merPct =
    rawExpense !== null && rawExpense >= 0
      ? Number((rawExpense * 100).toFixed(2))
      : null;

  // Dividend Yield & Rate
  const rawYield =
    rawNum(summaryDetail.yield) ??
    rawNum(stats.yield) ??
    rawNum(summaryDetail.dividendYield) ??
    rawNum(summaryDetail.trailingAnnualDividendYield);
  const dividendYieldPct =
    rawYield !== null && rawYield >= 0
      ? Number((rawYield * 100).toFixed(2))
      : null;

  const dividendRate = rawNum(summaryDetail.dividendRate);
  const exDividendDate = summaryDetail.exDividendDate?.fmt || null;

  // AUM & Market Cap
  const rawTotalAssets =
    rawNum(summaryDetail.totalAssets) ??
    rawNum(fundProfile.totalAssets) ??
    rawNum(stats.totalAssets);
  const aumLabel = formatCompactMoney(rawTotalAssets, currency);

  const rawMarketCap =
    rawNum(priceMod.marketCap) ?? rawNum(summaryDetail.marketCap);
  const marketCapLabel = formatCompactMoney(rawMarketCap, currency);

  // Valuation & Risk
  const rawPE = rawNum(summaryDetail.trailingPE);
  const trailingPE = rawPE !== null ? Number(rawPE.toFixed(2)) : null;

  const rawBeta = rawNum(summaryDetail.beta) ?? rawNum(stats.beta3Year);
  const beta = rawBeta !== null ? Number(rawBeta.toFixed(2)) : null;

  const category = fundProfile.categoryName || assetProfile.industry || null;
  const issuer = fundProfile.family || null;
  const sector = assetProfile.sector || null;
  const industry = assetProfile.industry || null;
  const headquarters =
    [assetProfile.city, assetProfile.state || assetProfile.country]
      .filter(Boolean)
      .join(', ') || null;
  const description = assetProfile.longBusinessSummary || null;
  const name = priceMod.longName || priceMod.shortName || null;
  const exchange = priceMod.exchangeName || null;

  // Top Holdings
  const rawHoldings = Array.isArray(topHoldingsMod.holdings)
    ? topHoldingsMod.holdings
    : [];
  const topHoldings = rawHoldings
    .map((item) => {
      const pctRaw = rawNum(item?.holdingPercent);
      const weightPct = pctRaw !== null ? Number((pctRaw * 100).toFixed(2)) : 0;
      const sym = String(item?.symbol || '').trim().toUpperCase();
      if (!sym || weightPct <= 0) return null;
      return {
        symbol: sym,
        name: String(item?.holdingName || sym).trim(),
        sector: null,
        weightPct,
      };
    })
    .filter(Boolean);

  // Sector Allocation
  const rawSectors = Array.isArray(topHoldingsMod.sectorWeightings)
    ? topHoldingsMod.sectorWeightings
    : [];
  const sectorAllocation = [];
  for (const entry of rawSectors) {
    if (!entry || typeof entry !== 'object') continue;
    for (const [key, val] of Object.entries(entry)) {
      const w = rawNum(val);
      if (w !== null && w > 0) {
        sectorAllocation.push({
          name: YAHOO_SECTOR_LABELS[key] || key,
          weightPct: Number((w * 100).toFixed(1)),
        });
      }
    }
  }
  sectorAllocation.sort((a, b) => b.weightPct - a.weightPct);

  return {
    name,
    exchange,
    currency,
    quoteType: priceMod.quoteType || null,
    merPct,
    dividendYieldPct,
    dividendRate,
    exDividendDate,
    aumLabel,
    // The raw figure too, to compare with the fund list's
    totalAssets: rawTotalAssets,
    marketCapLabel,
    trailingPE,
    beta,
    category,
    issuer,
    sector,
    industry,
    headquarters,
    // The company's country (a single-stock fund takes it as its own)
    country: assetProfile.country || null,
    description,
    topHoldings,
    sectorAllocation,
  };
}

async function fetchYahooChart(yahooSymbol, auth = null, retried = false) {
  const resolvedAuth = auth || (await fetchYahooAuth(retried));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHART_TIMEOUT_MS);

  try {
    const host = retried ? 'query2.finance.yahoo.com' : 'query1.finance.yahoo.com';
    const url = `https://${host}/v8/finance/chart/${encodeURIComponent(
      yahooSymbol
    )}?range=10y&interval=1d&events=div`;

    const headers = {
      'User-Agent': UA,
      Accept: 'application/json',
      ...(resolvedAuth?.cookie ? { Cookie: resolvedAuth.cookie } : {}),
    };

    const res = await fetch(url, {
      signal: controller.signal,
      headers,
      cache: 'no-store',
    });

    if ((res.status === 401 || res.status === 403 || res.status === 429) && !retried) {
      const freshAuth = await fetchYahooAuth(true);
      return fetchYahooChart(yahooSymbol, freshAuth, true);
    }

    if (!res.ok) return null;
    const payload = await res.json();
    const result = payload?.chart?.result?.[0];
    if (!result || !result.meta) return null;

    const meta = result.meta;
    const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
    const closes = Array.isArray(result.indicators?.quote?.[0]?.close)
      ? result.indicators.quote[0].close
      : [];

    const byDate = new Map();
    for (let i = 0; i < timestamps.length; i += 1) {
      const ts = Number(timestamps[i]);
      const closeVal = Number(closes[i]);
      if (!Number.isFinite(ts) || !Number.isFinite(closeVal) || closeVal <= 0) continue;
      const dateStr = new Date(ts * 1000).toISOString().slice(0, 10);
      byDate.set(dateStr, {
        close: Number(closeVal.toFixed(4)),
        ...barExtras(result.indicators?.quote?.[0], i),
      });
    }

    const history = Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, bar]) => ({ date, ...bar }));

    const regularMarketPrice = Number(meta.regularMarketPrice);
    const previousClose = Number(
      meta.previousClose ??
        meta.chartPreviousClose ??
        (history.length >= 2 ? history[history.length - 2].close : NaN)
    );

    const price = Number.isFinite(regularMarketPrice) ? regularMarketPrice : null;
    const prevClose = Number.isFinite(previousClose) && previousClose > 0 ? previousClose : null;
    const dayChange = price !== null && prevClose !== null ? price - prevClose : null;
    const dayChangePct =
      dayChange !== null && prevClose ? (dayChange / prevClose) * 100 : null;

    const high52 = Number(meta.fiftyTwoWeekHigh);
    const low52 = Number(meta.fiftyTwoWeekLow);
    const dayHigh = Number(meta.regularMarketDayHigh);
    const dayLow = Number(meta.regularMarketDayLow);
    const volume = Number(meta.regularMarketVolume);

    return {
      yahooSymbol: meta.symbol || yahooSymbol,
      quote: {
        price,
        previousClose: prevClose,
        dayChange,
        dayChangePct,
        marketTime: toIsoTime(meta.regularMarketTime),
        fiftyTwoWeekHigh: Number.isFinite(high52) ? high52 : null,
        fiftyTwoWeekLow: Number.isFinite(low52) ? low52 : null,
        dayHigh: Number.isFinite(dayHigh) ? dayHigh : null,
        dayLow: Number.isFinite(dayLow) ? dayLow : null,
        volume: Number.isFinite(volume) ? volume : null,
        currency: meta.currency || null,
        exchangeName: meta.fullExchangeName || meta.exchangeName || null,
        longName: meta.longName || meta.shortName || null,
        instrumentType: meta.instrumentType || null,
      },
      history,
      dividends: parseYahooDividends(result),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchYahooQuoteSummary(
  yahooSymbol,
  currencyFallback = null,
  auth = null,
  retried = false
) {
  const resolvedAuth = auth?.crumb ? auth : await fetchYahooAuth(retried);
  if (!resolvedAuth?.crumb) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SUMMARY_TIMEOUT_MS);

  try {
    const modules =
      'summaryDetail,fundProfile,topHoldings,assetProfile,defaultKeyStatistics,price';
    const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(
      yahooSymbol
    )}?modules=${modules}&crumb=${encodeURIComponent(resolvedAuth.crumb)}`;

    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': UA,
        Cookie: resolvedAuth.cookie,
        Accept: 'application/json',
      },
      cache: 'no-store',
    });

    if ((res.status === 401 || res.status === 403 || res.status === 429) && !retried) {
      const freshAuth = await fetchYahooAuth(true);
      return fetchYahooQuoteSummary(yahooSymbol, currencyFallback, freshAuth, true);
    }

    if (!res.ok) return null;
    const payload = await res.json();
    const result = payload?.quoteSummary?.result?.[0];
    return parseYahooQuoteSummary(result, currencyFallback);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCoinGeckoHistory(symbol) {
  const baseSym = symbol.split(/[-/]/)[0];
  const coinId = COINGECKO_IDS[baseSym];
  if (!coinId) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), COINGECKO_TIMEOUT_MS);

  try {
    const url = `https://api.coingecko.com/api/v3/coins/${coinId}/market_chart?vs_currency=cad&days=365&interval=daily`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': UA,
        Accept: 'application/json',
      },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const payload = await res.json();
    const prices = Array.isArray(payload?.prices) ? payload.prices : [];
    if (prices.length === 0) return null;

    const byDate = new Map();
    for (const entry of prices) {
      const ts = Number(entry?.[0]);
      const val = Number(entry?.[1]);
      if (!Number.isFinite(ts) || !Number.isFinite(val) || val <= 0) continue;
      const dateStr = new Date(ts).toISOString().slice(0, 10);
      byDate.set(dateStr, Number(val.toFixed(4)));
    }

    const history = Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, close]) => ({ date, close }));
    if (history.length === 0) return null;

    const closeVals = history.map((h) => h.close);
    const price = closeVals[closeVals.length - 1];
    const prevClose = closeVals.length >= 2 ? closeVals[closeVals.length - 2] : price;
    const dayChange = price - prevClose;
    const dayChangePct = prevClose > 0 ? (dayChange / prevClose) * 100 : 0;

    return {
      yahooSymbol: `${baseSym}-CAD`,
      quote: {
        price,
        previousClose: prevClose,
        dayChange,
        dayChangePct,
        fiftyTwoWeekHigh: Math.max(...closeVals),
        fiftyTwoWeekLow: Math.min(...closeVals),
        dayHigh: null,
        dayLow: null,
        volume: null,
        currency: 'CAD',
        exchangeName: 'CoinGecko Spot',
        longName: baseSym === 'BTC' ? 'Bitcoin' : 'Ethereum',
        instrumentType: 'CRYPTOCURRENCY',
      },
      history,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// The day comes every minute: the page groups the minutes into the interval chosen (5 min, 1 h…)
async function fetchYahooIntraday(yahooSymbol, auth = null, retried = false, range = '1d', interval = '1m') {
  const resolvedAuth = auth || (await fetchYahooAuth(retried));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHART_TIMEOUT_MS);

  try {
    const host = retried ? 'query2.finance.yahoo.com' : 'query1.finance.yahoo.com';
    const url = `https://${host}/v8/finance/chart/${encodeURIComponent(
      yahooSymbol
    )}?range=${range}&interval=${interval}`;

    const headers = {
      'User-Agent': UA,
      Accept: 'application/json',
      ...(resolvedAuth?.cookie ? { Cookie: resolvedAuth.cookie } : {}),
    };

    const res = await fetch(url, {
      signal: controller.signal,
      headers,
      cache: 'no-store',
    });

    if ((res.status === 401 || res.status === 403 || res.status === 429) && !retried) {
      const freshAuth = await fetchYahooAuth(true);
      return fetchYahooIntraday(yahooSymbol, freshAuth, true, range, interval);
    }
    // Turned away again: a minute's pause for the live prices
    if (res.status === 429) pauseYahoo();

    if (!res.ok) return null;
    const payload = await res.json();
    const result = payload?.chart?.result?.[0];
    if (!result || !result.meta) return null;

    const meta = result.meta;
    const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
    const closes = Array.isArray(result.indicators?.quote?.[0]?.close)
      ? result.indicators.quote[0].close
      : [];

    const byIso = new Map();
    for (let i = 0; i < timestamps.length; i += 1) {
      const ts = Number(timestamps[i]);
      const closeVal = Number(closes[i]);
      if (!Number.isFinite(ts) || !Number.isFinite(closeVal) || closeVal <= 0) continue;
      const isoStr = new Date(ts * 1000).toISOString();
      byIso.set(isoStr, {
        close: Number(closeVal.toFixed(4)),
        ...barExtras(result.indicators?.quote?.[0], i),
      });
    }

    const intradayHistory = Array.from(byIso.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([timestamp, bar]) => ({ timestamp, ...bar }));

    const prevRaw = Number(meta.chartPreviousClose ?? meta.previousClose);
    const previousClose =
      Number.isFinite(prevRaw) && prevRaw > 0 ? prevRaw : null;
    const marketRaw = Number(meta.regularMarketPrice);
    const regularMarketPrice =
      Number.isFinite(marketRaw) && marketRaw > 0
        ? marketRaw
        : intradayHistory.length > 0
          ? intradayHistory[intradayHistory.length - 1].close
          : null;

    // Each bar is named by its start (the last is 3:55 PM): the last trade, at the close once
    // the market has closed (4:00 PM), ends the line
    const lastTrade = Number(meta.regularMarketTime);
    const lastBar = intradayHistory.at(-1);
    if (
      regularMarketPrice &&
      Number.isFinite(lastTrade) &&
      lastBar &&
      lastTrade * 1000 > Date.parse(lastBar.timestamp)
    ) {
      // A last trade in the final seconds (3:59:48 PM) is the close, at 4:00 PM
      const close = Number(meta.currentTradingPeriod?.regular?.end);
      const at = Number.isFinite(close) && close >= lastTrade && close - lastTrade < 120 ? close : lastTrade;
      intradayHistory.push({
        timestamp: new Date(at * 1000).toISOString(),
        close: Number(regularMarketPrice.toFixed(4)),
      });
    }

    return {
      previousClose,
      regularMarketPrice,
      currency: meta.currency || null,
      marketTime: toIsoTime(meta.regularMarketTime),
      intradayHistory,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Daily closing prices since a day, with the share splits after it. Null when unavailable. */
export async function fetchDailyCloses(symbol, since) {
  const period1 = Math.floor(Date.parse(`${since}T00:00:00Z`) / 1000) - 7 * 24 * 60 * 60;
  const period2 = Math.floor(Date.now() / 1000);
  const toDay = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        symbol
      )}?period1=${period1}&period2=${period2}&interval=1d&events=split`,
      {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(CHART_TIMEOUT_MS),
        cache: 'no-store',
      }
    );
    if (!res.ok) return null;
    const result = (await res.json())?.chart?.result?.[0];
    const closes = result?.indicators?.quote?.[0]?.close || [];
    return {
      currency: result?.meta?.currency || null,
      history: (result?.timestamp || [])
        .map((seconds, i) => ({ date: toDay(seconds), close: Number(closes[i]) }))
        .filter((point) => point.close > 0),
      splits: Object.values(result?.events?.splits || {}).map((split) => ({
        date: toDay(split.date),
        ratio: split.numerator / split.denominator,
      })),
    };
  } catch {
    return null;
  }
}

async function fetchYahooMaxHistory(yahooSymbol, auth = null, retried = false) {
  const resolvedAuth = auth || (await fetchYahooAuth(retried));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHART_TIMEOUT_MS);

  try {
    const host = retried ? 'query2.finance.yahoo.com' : 'query1.finance.yahoo.com';
    const url = `https://${host}/v8/finance/chart/${encodeURIComponent(
      yahooSymbol
    )}?range=max&interval=1wk&events=div`;

    const headers = {
      'User-Agent': UA,
      Accept: 'application/json',
      ...(resolvedAuth?.cookie ? { Cookie: resolvedAuth.cookie } : {}),
    };

    const res = await fetch(url, {
      signal: controller.signal,
      headers,
      cache: 'no-store',
    });

    if ((res.status === 401 || res.status === 403 || res.status === 429) && !retried) {
      const freshAuth = await fetchYahooAuth(true);
      return fetchYahooMaxHistory(yahooSymbol, freshAuth, true);
    }

    if (!res.ok) return [];
    const payload = await res.json();
    const result = payload?.chart?.result?.[0];
    if (!result) return [];

    const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
    const closes = Array.isArray(result.indicators?.quote?.[0]?.close)
      ? result.indicators.quote[0].close
      : [];

    const byDate = new Map();
    for (let i = 0; i < timestamps.length; i += 1) {
      const ts = Number(timestamps[i]);
      const closeVal = Number(closes[i]);
      if (!Number.isFinite(ts) || !Number.isFinite(closeVal) || closeVal <= 0) continue;
      const dateStr = new Date(ts * 1000).toISOString().slice(0, 10);
      byDate.set(dateStr, {
        close: Number(closeVal.toFixed(4)),
        ...barExtras(result.indicators?.quote?.[0], i),
      });
    }

    const weekly = Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, bar]) => ({ date, ...bar }));
    // The dividends ride along on the list, so its callers keep treating it as the closes
    weekly.dividends = parseYahooDividends(result);
    return weekly;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The dividends paid per share, from the chart's dividend events: [{ date, amount }], oldest first.
 * Like the closes, they are adjusted for splits.
 */
export function parseYahooDividends(result) {
  const events = result?.events?.dividends;
  if (!events || typeof events !== 'object') return [];
  const byDate = new Map();
  for (const event of Object.values(events)) {
    const ts = Number(event?.date);
    const amount = Number(event?.amount);
    if (!Number.isFinite(ts) || !(amount > 0)) continue;
    byDate.set(new Date(ts * 1000).toISOString().slice(0, 10), Number(amount.toFixed(6)));
  }
  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, amount]) => ({ date, amount }));
}

function mergeDividends(...lists) {
  const byDate = new Map();
  for (const list of lists) for (const d of list || []) if (!byDate.has(d.date)) byDate.set(d.date, d.amount);
  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, amount]) => ({ date, amount }));
}

function mergeMaxAndDailyHistory(maxHist = [], dailyHist = []) {
  if (!Array.isArray(dailyHist) || dailyHist.length === 0) {
    return Array.isArray(maxHist) ? maxHist : [];
  }
  if (!Array.isArray(maxHist) || maxHist.length === 0) {
    return dailyHist;
  }
  const earliestDaily = dailyHist[0].date;
  const prefix = maxHist.filter((pt) => pt.date < earliestDaily);
  return [...prefix, ...dailyHist];
}

/**
 * Fetches live quote metadata, 10Y daily price history, 1D intraday 5m history,
 * and live Yahoo Finance quoteSummary fundamentals, caching per symbol.
 */
export async function fetchInstrumentMarketData(rawSymbol) {
  const symbol = normalizeLookupSymbol(rawSymbol);
  const catalogProfile = getInstrumentCatalogProfile(symbol);
  const primaryYahooSymbol = catalogProfile?.yahooSymbol || symbol;

  if (!primaryYahooSymbol) {
    return {
      symbol,
      yahooSymbol: symbol,
      liveAvailable: false,
      fundamentalsLive: false,
      quote: null,
      history: [],
      intradayHistory: [],
      fundamentals: null,
    };
  }

  const useCache = process.env.NODE_ENV !== 'test';
  if (useCache) {
    const cached = symbolCache.get(`${MARKET_DATA_VERSION}:${symbol}`);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
  }

  const auth = await fetchYahooAuth();

  let [parsedChart, maxHist, intraday, fundamentals, week] = await Promise.all([
    fetchYahooChart(primaryYahooSymbol, auth),
    fetchYahooMaxHistory(primaryYahooSymbol, auth),
    fetchYahooIntraday(primaryYahooSymbol, auth),
    fetchYahooQuoteSummary(primaryYahooSymbol, catalogProfile?.currency || null, auth),
    // The past week every 30 minutes, for the 1W chart (daily closes give it 5 points or fewer)
    fetchYahooIntraday(primaryYahooSymbol, auth, false, '5d', '30m'),
  ]);

  let resolvedYahooSymbol = parsedChart?.yahooSymbol || primaryYahooSymbol;

  if (
    !parsedChart &&
    !primaryYahooSymbol.includes('.') &&
    !primaryYahooSymbol.includes('-')
  ) {
    const fallbackSym = `${primaryYahooSymbol}.TO`;
    const [fbChart, fbMaxHist, fbIntraday, fbFundamentals, fbWeek] = await Promise.all([
      fetchYahooChart(fallbackSym, auth),
      fetchYahooMaxHistory(fallbackSym, auth),
      fetchYahooIntraday(fallbackSym, auth),
      fetchYahooQuoteSummary(fallbackSym, catalogProfile?.currency || 'CAD', auth),
      fetchYahooIntraday(fallbackSym, auth, false, '5d', '30m'),
    ]);
    if (fbChart || fbMaxHist.length > 0 || fbIntraday || fbFundamentals) {
      parsedChart = fbChart;
      maxHist = fbMaxHist.length > 0 ? fbMaxHist : maxHist;
      intraday = fbIntraday || intraday;
      week = fbWeek || week;
      fundamentals = fbFundamentals || fundamentals;
      resolvedYahooSymbol = fbChart?.yahooSymbol || fallbackSym;
    }
  }

  if (!parsedChart) {
    const baseSym = symbol.split(/[-/]/)[0];
    if (baseSym === 'BTC' || baseSym === 'ETH') {
      const cgChart = await fetchCoinGeckoHistory(symbol);
      if (cgChart) {
        parsedChart = cgChart;
        resolvedYahooSymbol = cgChart.yahooSymbol;
      }
    }
  }

  let resolvedQuote = parsedChart?.quote ? { ...parsedChart.quote } : null;
  if (resolvedQuote && intraday?.previousClose) {
    resolvedQuote.previousClose = intraday.previousClose;
    resolvedQuote.marketTime = intraday.marketTime || resolvedQuote.marketTime;
    if (resolvedQuote.price !== null && resolvedQuote.price !== undefined) {
      resolvedQuote.dayChange = resolvedQuote.price - intraday.previousClose;
      resolvedQuote.dayChangePct =
        (resolvedQuote.dayChange / intraday.previousClose) * 100;
    }
  }

  // One-point bad prints left out, so the chart and its all-time high are of real prices
  const mergedHistory = dropSpikes(mergeMaxAndDailyHistory(maxHist, parsedChart?.history || []));

  const result = {
    symbol,
    yahooSymbol: resolvedYahooSymbol,
    liveAvailable: Boolean(parsedChart || mergedHistory.length > 0 || (intraday?.intradayHistory?.length > 0)),
    fundamentalsLive: Boolean(fundamentals),
    quote: resolvedQuote,
    history: mergedHistory,
    dividends: mergeDividends(parsedChart?.dividends, maxHist?.dividends),
    intradayHistory: intraday?.intradayHistory || [],
    weekHistory: week?.intradayHistory || [],
    fundamentals: fundamentals || null,
  };
  // Yahoo's yield checked against the payments themselves (it can mix up currencies).
  if (result.fundamentals && (result.fundamentals.dividendYieldPct != null || result.dividends.length > 0)) {
    const published = result.fundamentals.dividendYieldPct;
    const checked = checkedDividendYield(
      published,
      result.dividends,
      Number(resolvedQuote?.price),
      Date.now(),
      catalogProfile?.dividendFrequency || null
    );
    result.fundamentals = {
      ...result.fundamentals,
      dividendYieldPct: checked,
      // Worked out from the payments in place of Yahoo's figure: an estimate
      dividendYieldEstimated: checked != null && checked !== published,
    };
  }

  if (useCache && (result.liveAvailable || result.fundamentalsLive)) {
    if (symbolCache.size >= MAX_SYMBOL_CACHE) {
      const oldestKey = symbolCache.keys().next().value;
      if (oldestKey) symbolCache.delete(oldestKey);
    }
    symbolCache.set(`${MARKET_DATA_VERSION}:${symbol}`, {
      expiresAt: Date.now() + SYMBOL_CACHE_TTL_MS,
      value: result,
    });
  }

  return result;
}

/** Yahoo's symbol for a ticker; the brokerages write TSX Venture tickers as .VN. */
function resolveYahooSymbol(ticker) {
  const symbol = normalizeLookupSymbol(ticker);
  return getInstrumentCatalogProfile(symbol)?.yahooSymbol || symbol.replace(/\.VN$/, '.V');
}

const batchQuoteCache = new Map();
// How old a kept price may be: 2 minutes for most pages; the live dashboard asks for 8 seconds,
// just under its 10-second refresh, so each refresh gets a new price
export const QUOTE_MAX_AGE_MS = 2 * 60 * 1000;
export const LIVE_QUOTE_MAX_AGE_MS = 8 * 1000;
// Kept for the pause below: the last known price, however old
const LAST_KNOWN_MS = 24 * 60 * 60 * 1000;

// When Yahoo turns a request away (too many), no one asks it again for a minute: every page gets
// the last known prices meanwhile, so the app is not blocked for everyone
const YAHOO_PAUSE_MS = 60 * 1000;
let yahooPausedUntil = 0;
function pauseYahoo() {
  yahooPausedUntil = Date.now() + YAHOO_PAUSE_MS;
}
export function isYahooPaused(now = Date.now()) {
  return now < yahooPausedUntil;
}
/** For tests: the pause lifted and the kept prices let go. */
export function resetQuoteState() {
  yahooPausedUntil = 0;
  batchQuoteCache.clear();
}

/**
 * Fetches lightweight regular-market-hours (9:30 AM – 4:00 PM) day change quotes
 * for a list of ticker symbols in parallel.
 */
export async function fetchLiveQuotesBatch(symbols = [], { maxAgeMs = QUOTE_MAX_AGE_MS } = {}) {
  const unique = Array.from(
    new Set(
      (symbols || [])
        .map((s) => String(s || '').trim().toUpperCase())
        .filter((s) => s && s !== 'CASH' && !s.endsWith('-CASH'))
    )
  ).slice(0, 60);

  if (unique.length === 0) return {};

  const now = Date.now();
  const quotes = {};
  const toFetch = [];

  const paused = isYahooPaused(now);
  for (const sym of unique) {
    const cached = batchQuoteCache.get(sym);
    const age = cached ? now - cached.fetchedAt : Infinity;
    if (cached && (age < maxAgeMs || (paused && age < LAST_KNOWN_MS))) {
      quotes[sym] = cached.value;
    } else if (!paused) {
      toFetch.push(sym);
    }
  }

  if (toFetch.length === 0) return quotes;

  let auth = await fetchYahooAuth().catch(() => null);
  if (!auth?.crumb) {
    auth = await fetchYahooAuth(true).catch(() => null);
  }

  // 1. Try single batch v7/finance/quote request first to avoid Yahoo 429 rate limits
  if (auth?.crumb && auth?.cookie) {
    const runBatchQuote = async (authObj) => {
      const candidateMap = new Map(); // yahooSym -> original sym
      const querySyms = [];
      for (const sym of toFetch) {
        const primary = resolveYahooSymbol(sym);
        querySyms.push(primary);
        if (!candidateMap.has(primary)) candidateMap.set(primary, sym);
        if (!primary.includes('.') && !primary.includes('-')) {
          const toSym = `${primary}.TO`;
          const neSym = `${primary}.NE`;
          querySyms.push(toSym, neSym);
          if (!candidateMap.has(toSym)) candidateMap.set(toSym, sym);
          if (!candidateMap.has(neSym)) candidateMap.set(neSym, sym);
        }
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), CHART_TIMEOUT_MS);
      const quoteUrl = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(
        Array.from(new Set(querySyms)).join(',')
      )}&crumb=${encodeURIComponent(authObj.crumb)}`;

      const res = await fetch(quoteUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': UA,
          Accept: 'application/json',
          Cookie: authObj.cookie,
        },
        cache: 'no-store',
      }).finally(() => clearTimeout(timer));

      return { res, candidateMap };
    };

    try {
      let { res, candidateMap } = await runBatchQuote(auth);
      if (res.status === 401 || res.status === 403) {
        const fresh = await fetchYahooAuth(true).catch(() => null);
        if (fresh?.crumb && fresh?.cookie) {
          auth = fresh;
          ({ res, candidateMap } = await runBatchQuote(fresh));
        }
      }
      // Turned away: a minute's pause, with the last known prices meanwhile
      if (res.status === 429) {
        pauseYahoo();
        return withLastKnown(unique, quotes);
      }

      if (res.ok) {
        const payload = await res.json();
        const rows = Array.isArray(payload?.quoteResponse?.result)
          ? payload.quoteResponse.result
          : [];
        for (const r of rows) {
          const rSym = String(r?.symbol || '').toUpperCase();
          const origSym = candidateMap.get(rSym);
          if (!origSym || quotes[origSym]) continue;
          const price = Number(r?.regularMarketPrice);
          const prev = Number(r?.regularMarketPreviousClose);
          const pctRaw = Number(r?.regularMarketChangePercent);
          const chgRaw = Number(r?.regularMarketChange);
          if (Number.isFinite(price) && price > 0 && Number.isFinite(prev) && prev > 0) {
            const dayChange = Number.isFinite(chgRaw) ? chgRaw : price - prev;
            const dayChangePct = Number.isFinite(pctRaw) ? pctRaw : (dayChange / prev) * 100;
            const quoteObj = {
              price,
              previousClose: prev,
              dayChange: Number(dayChange.toFixed(4)),
              dayChangePct: Number(dayChangePct.toFixed(4)),
              currency: r?.currency || null,
              name: r?.longName || r?.shortName || null,
              marketTime: toIsoTime(r?.regularMarketTime),
              // Already a percentage here, unlike in quoteSummary. Over 100% is Yahoo mixing up
              // currencies (a dividend in won over a US dollar price), so it is left out.
              dividendYieldPct: rawNum(r?.dividendYield) <= 100 ? rawNum(r?.dividendYield) : null,
              // The year's low and high, for the Watchlist's 52-week bar
              fiftyTwoWeekLow: Number(r?.fiftyTwoWeekLow) > 0 ? Number(r.fiftyTwoWeekLow) : null,
              fiftyTwoWeekHigh: Number(r?.fiftyTwoWeekHigh) > 0 ? Number(r.fiftyTwoWeekHigh) : null,
            };
            quotes[origSym] = quoteObj;
            batchQuoteCache.set(origSym, {
              fetchedAt: Date.now(),
              value: quoteObj,
            });
          }
        }
      }
    } catch {
      // Fall through to per-symbol chart fallback
    }
  }

  const remaining = toFetch.filter((sym) => !quotes[sym]);

  for (let i = 0; i < remaining.length; i += 6) {
    // Turned away on the way: the rest wait for the pause to end
    if (isYahooPaused()) return withLastKnown(unique, quotes);
    const chunk = remaining.slice(i, i + 6);
    await Promise.all(
      chunk.map(async (sym) => {
        const primary = resolveYahooSymbol(sym);
        let intraday = await fetchYahooIntraday(primary, auth);
        if (
          (!intraday || !intraday.previousClose || !intraday.regularMarketPrice) &&
          !primary.includes('.') &&
          !primary.includes('-')
        ) {
          const fb = await fetchYahooIntraday(`${primary}.TO`, auth);
          if (fb && fb.previousClose && fb.regularMarketPrice) {
            intraday = fb;
          }
        }

        if (intraday?.previousClose && intraday?.regularMarketPrice) {
          const dayChange = intraday.regularMarketPrice - intraday.previousClose;
          const dayChangePct = (dayChange / intraday.previousClose) * 100;
          const quoteObj = {
            price: intraday.regularMarketPrice,
            previousClose: intraday.previousClose,
            dayChange: Number(dayChange.toFixed(4)),
            dayChangePct: Number(dayChangePct.toFixed(4)),
            currency: intraday.currency || null,
            marketTime: intraday.marketTime,
          };
          quotes[sym] = quoteObj;
          batchQuoteCache.set(sym, {
            fetchedAt: Date.now(),
            value: quoteObj,
          });
        }
      })
    );
  }

  return quotes;
}

/** The prices got, with the last known price of each of the rest (during a pause). */
function withLastKnown(symbols, quotes) {
  const now = Date.now();
  const out = { ...quotes };
  for (const sym of symbols) {
    const cached = batchQuoteCache.get(sym);
    if (!out[sym] && cached && now - cached.fetchedAt < LAST_KNOWN_MS) out[sym] = cached.value;
  }
  return out;
}

// Yahoo's sector names for a company, as the fund sector weights name them
const STOCK_SECTOR_LABELS = {
  Technology: 'Information Technology',
  'Financial Services': 'Financials',
  Healthcare: 'Health Care',
  'Consumer Cyclical': 'Consumer Discretionary',
  'Consumer Defensive': 'Consumer Staples',
  'Communication Services': 'Communication Services',
  Industrials: 'Industrials',
  Energy: 'Energy',
  'Basic Materials': 'Materials',
  Utilities: 'Utilities',
  'Real Estate': 'Real Estate',
};
const TYPE_OF_QUOTE = {
  ETF: 'ETF',
  MUTUALFUND: 'ETF',
  EQUITY: 'Stock',
  CRYPTOCURRENCY: 'Crypto',
};
// A fund with more than this in one sector counts as that sector's
const MAIN_SECTOR_PCT = 40;
const PROFILE_TTL_MS = 24 * 60 * 60 * 1000;
const profileCache = new Map();

/**
 * What each security is, to sort a list by: { type: 'ETF' | 'Stock' | 'Crypto' | null,
 * category, sector, merPct, dividendYieldPct, sectorAllocation, topHoldings } by symbol, from
 * Yahoo. A fund's category is the one its data names ('Global Equity'); its sector, the one with
 * over 40% of it, else 'Broad market' (none for one without sector weights, such as a bond fund).
 * Kept for a day.
 */
export async function fetchInstrumentProfiles(symbols = []) {
  const unique = [...new Set(symbols.map((s) => String(s || '').trim().toUpperCase()))]
    .filter(Boolean)
    .slice(0, 60);
  const now = Date.now();
  const out = {};
  const toFetch = [];
  for (const sym of unique) {
    const cached = profileCache.get(sym);
    if (cached && cached.expiresAt > now) out[sym] = cached.value;
    else toFetch.push(sym);
  }
  if (!toFetch.length) return out;
  const auth = await fetchYahooAuth().catch(() => null);
  for (let i = 0; i < toFetch.length; i += 6) {
    await Promise.all(
      toFetch.slice(i, i + 6).map(async (sym) => {
        const catalog = getInstrumentCatalogProfile(sym);
        const summary = await fetchYahooQuoteSummary(
          catalog?.yahooSymbol || resolveYahooSymbol(sym),
          null,
          auth
        );
        const type =
          TYPE_OF_QUOTE[String(summary?.quoteType || '').toUpperCase()] ||
          (catalog?.assetType === 'Equity' ? 'Stock' : catalog?.assetType) ||
          null;
        const top = (summary?.sectorAllocation || [])[0];
        const sector =
          type === 'Stock'
            ? STOCK_SECTOR_LABELS[summary?.sector] || summary?.sector || null
            : type === 'ETF' && top
              ? Number(top.weightPct) > MAIN_SECTOR_PCT
                ? top.name
                : 'Broad market'
              : null;
        const value = {
          type,
          category: (type === 'ETF' && summary?.category) || null,
          sector,
          merPct: summary?.merPct ?? null,
          dividendYieldPct: summary?.dividendYieldPct ?? null,
          sectorAllocation: Array.isArray(summary?.sectorAllocation) ? summary.sectorAllocation : [],
          topHoldings: Array.isArray(summary?.topHoldings) ? summary.topHoldings : [],
        };
        out[sym] = value;
        // A failed lookup is tried again next time
        if (summary) profileCache.set(sym, { expiresAt: Date.now() + PROFILE_TTL_MS, value });
      })
    );
  }
  return out;
}

const tickCache = new Map();

/**
 * The latest pre-market or after-hours trade at or after `since` (seconds), from Yahoo's
 * minute bars with extended hours: { price, time } or null when none has traded.
 */
async function fetchExtendedTrade(symbol, auth, since) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHART_TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        symbol
      )}?range=1d&interval=1m&includePrePost=true`,
      {
        signal: controller.signal,
        headers: {
          'User-Agent': UA,
          Accept: 'application/json',
          ...(auth?.cookie ? { Cookie: auth.cookie } : {}),
        },
        cache: 'no-store',
      }
    );
    if (!res.ok) return null;
    const result = (await res.json())?.chart?.result?.[0];
    const times = result?.timestamp || [];
    const closes = result?.indicators?.quote?.[0]?.close || [];
    for (let i = times.length - 1; i >= 0; i -= 1) {
      if (times[i] < since) break;
      const price = Number(closes[i]);
      if (Number.isFinite(price) && price > 0) return { price, time: toIsoTime(times[i]) };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** A coin's spot price from Coinbase's public price feed (no account), or null. */
async function fetchCoinbaseSpot(base, currency) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(`https://api.coinbase.com/v2/prices/${base}-${currency}/spot`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const price = Number((await res.json())?.data?.amount);
    if (!Number.isFinite(price) || price <= 0) return null;
    return { price, time: new Date().toISOString(), marketState: 'REGULAR' };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
const TICK_TTL_MS = 1000;

/**
 * The latest price of one symbol for the live (1 second) chart: { price, time, marketState }
 * or null. Read from Yahoo's chart summary (a small request); one read a second per symbol
 * serves every viewer.
 */
export async function fetchLatestTick(ticker) {
  const symbol = resolveYahooSymbol(ticker);
  if (!symbol) return null;
  const cached = tickCache.get(symbol);
  if (cached && (cached.pending || cached.expiresAt > Date.now())) {
    return cached.pending || cached.value;
  }
  const pending = (async () => {
    // Crypto (BTC-CAD…): Coinbase's public spot price moves each second; Yahoo's about once a
    // minute, a few minutes late
    const pair = /^([A-Z0-9]{2,10})-(CAD|USD|EUR|GBP)$/.exec(symbol);
    if (pair) {
      const spot = await fetchCoinbaseSpot(pair[1], pair[2]);
      if (spot) return spot;
    }
    const auth = await fetchYahooAuth().catch(() => null);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHART_TIMEOUT_MS);
    try {
      const res = await fetch(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
          symbol
        )}?range=1d&interval=1d`,
        {
          signal: controller.signal,
          headers: {
            'User-Agent': UA,
            Accept: 'application/json',
            ...(auth?.cookie ? { Cookie: auth.cookie } : {}),
          },
          cache: 'no-store',
        }
      );
      if (!res.ok) return null;
      const meta = (await res.json())?.chart?.result?.[0]?.meta;
      const price = Number(meta?.regularMarketPrice);
      if (!Number.isFinite(price) || price <= 0) return null;
      const now = Date.now() / 1000;
      const periods = meta?.currentTradingPeriod || {};
      const within = (period) => period && now >= period.start && now < period.end;
      if (within(periods.regular)) {
        return { price, time: toIsoTime(meta.regularMarketTime), marketState: 'REGULAR' };
      }
      // Before the open or after the close, US stocks trade on (pre-market 4 to 9:30 AM,
      // after hours 4 to 8 PM): the latest trade then, when there is one
      const extended = within(periods.pre) ? 'PRE' : within(periods.post) ? 'POST' : null;
      if (extended) {
        const trade = await fetchExtendedTrade(symbol, auth, periods[extended.toLowerCase()].start);
        if (trade) return { ...trade, marketState: extended };
      }
      return { price, time: toIsoTime(meta.regularMarketTime), marketState: 'CLOSED' };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  })();
  tickCache.set(symbol, { pending });
  const value = await pending;
  tickCache.set(symbol, { value, expiresAt: Date.now() + TICK_TTL_MS });
  return value;
}

/**
 * A fund's latest top 10 holdings from Yahoo ({ symbol, name, weightPct }), for funds whose own
 * full list cannot be read; [] when there is none.
 */
export async function fetchTopHoldings(symbol) {
  const summary = await fetchYahooQuoteSummary(resolveYahooSymbol(symbol)).catch(() => null);
  return Array.isArray(summary?.topHoldings) ? summary.topHoldings : [];
}
