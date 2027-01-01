/**
 * Formatting helpers for currency, percentages, quantities, and dates.
 * Always keeps CAD and USD visually explicit so values are never conflated.
 */

export function formatSymbol(ticker) {
  if (!ticker) return '—';
  return String(ticker)
    .trim()
    .toUpperCase()
    .replace(/\.(TO|NE|V|CN|TSX|TSXV|TRT)$/i, '');
}

export function getAccountDisplayName(account) {
  const isName = typeof account === 'string';
  const nickname = !isName ? String(account?.nickname || '').trim() : '';
  if (nickname) return nickname;

  const rawType = !isName ? String(account?.accountType || '').trim() : '';
  const upper = rawType.toUpperCase();
  if (['TFSA', 'RRSP', 'FHSA', 'RESP'].includes(upper)) return upper;
  if (upper === 'PERSONAL') return 'Personal';
  if (upper === 'MSB') return 'Cash & Save';
  if (upper === 'CRYPTO') return 'Crypto';

  const accountName = isName ? account : account?.accountName;
  const stripped = String(accountName || '')
    .replace(/^Wealthsimple\s+Trade\s+/i, '')
    .replace(/^Individual\s+/i, '')
    .trim();
  return stripped || rawType || 'Investment Account';
}

export function formatCurrency(value, currency = 'CAD', options = {}) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—';
  }
  const { compact = false, showCode = false, decimals = 2 } = options;
  const num = Number(value);
  const abs = Math.abs(num);

  if (compact && abs >= 1000) {
    const formatted = new Intl.NumberFormat('en-CA', {
      style: 'currency',
      currency,
      currencyDisplay: 'narrowSymbol',
      notation: 'compact',
      maximumFractionDigits: 1,
    })
      .format(num)
      .replace(/^(-?)(?:US|CA)\$/, '$1$');
    return showCode ? `${formatted} ${currency}` : formatted;
  }

  const formatted = new Intl.NumberFormat('en-CA', {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
    .format(num)
    .replace(/^(-?)(?:US|CA)\$/, '$1$');

  return showCode ? `${formatted} ${currency}` : formatted;
}

/** An estimate, rounded to read at a glance: $1.36M, $709K. Under $10,000 it stays exact. */
export function formatEstimate(value, currency = 'CAD') {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—';
  }
  const num = Number(value);
  if (Math.abs(num) < 10000) return formatCurrency(num, currency, { decimals: 0 });
  return new Intl.NumberFormat('en-CA', {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    notation: 'compact',
    maximumSignificantDigits: 3,
  })
    .format(num)
    .replace(/^(-?)(?:US|CA)\$/, '$1$');
}

/**
 * An amount as the page shows it: with the page in USD, a CAD amount in US dollars at `usdToCad`
 * CAD to the dollar. Anything else, or without a rate, stays as it is.
 */
export function inView(amount, currency, displayCurrency, usdToCad) {
  const num = Number(amount);
  const rate = Number(usdToCad);
  if (
    displayCurrency === 'USD' &&
    (currency || 'CAD') === 'CAD' &&
    rate > 0 &&
    amount !== null &&
    amount !== undefined &&
    amount !== '' &&
    Number.isFinite(num)
  ) {
    return { amount: num / rate, currency: 'USD' };
  }
  return { amount, currency };
}

/** An amount formatted as the page shows it: see inView. */
export function formatInView(amount, currency, displayCurrency, usdToCad) {
  const shown = inView(amount, currency, displayCurrency, usdToCad);
  return formatCurrency(shown.amount, shown.currency);
}

/**
 * The cash held in each currency, on one line: each in its own currency, or with the page in USD,
 * both in US dollars, the Canadian cash named as such. `money(value, currency)` formats.
 */
export function cashSplitText({ cadNative, usdNative, displayCurrency, usdToCad, money }) {
  if (displayCurrency === 'USD' && Number(usdToCad) > 0) {
    return `${money(Number(cadNative || 0) / Number(usdToCad), 'USD')} Canadian · ${money(usdNative, 'USD')} US`;
  }
  return `${money(cadNative, 'CAD')} CAD · ${money(usdNative, 'USD')} USD`;
}

/**
 * A size written out, such as "$24.4B CAD", as the page shows it: with the page in USD, a CAD one
 * in US dollars ("$17.0B USD"). Anything it can't read stays as it is.
 */
export function sizeLabelInView(label, displayCurrency, usdToCad) {
  const rate = Number(usdToCad);
  if (displayCurrency !== 'USD' || !(rate > 0) || typeof label !== 'string') return label;
  const m = label.trim().match(/^\$([\d,.]+)\s*([KMBT]?)\s*CAD$/i);
  if (!m) return label;
  const unit = m[2].toUpperCase();
  const value = Number(m[1].replace(/,/g, '')) / rate;
  const digits = unit === 'T' ? 2 : unit ? 1 : 0;
  const number = unit ? value.toFixed(digits) : Math.round(value).toLocaleString('en-CA');
  return `$${number}${unit} USD`;
}

export function formatSignedCurrency(value, currency = 'CAD', options = {}) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—';
  }
  const num = Number(value);
  const sign = num > 0 ? '+' : num < 0 ? '-' : '';
  return `${sign}${formatCurrency(Math.abs(num), currency, options)}`;
}

export function formatPercent(value, { signed = false, decimals = 2 } = {}) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—';
  }
  const num = Number(value);
  const sign = signed && num > 0 ? '+' : '';
  return `${sign}${num.toFixed(decimals)}%`;
}

export function formatQuantity(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—';
  }
  const num = Number(value);
  return Number.isInteger(num)
    ? num.toLocaleString('en-CA')
    : num.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}

export function formatShortDate(dateValue) {
  if (!dateValue) return '—';
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return String(dateValue);
  return new Intl.DateTimeFormat('en-CA', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function formatRelativeTime(dateValue, nowMs = null) {
  if (!dateValue) return 'Never';
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  if (nowMs === null) {
    return formatShortDate(dateValue);
  }
  const diffMs = nowMs - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

export const HIDDEN_AMOUNT = '$••••••';

export function maskAmount(formattedValue, hideBalances = false) {
  if (!hideBalances) return formattedValue;
  return '••••';
}

const TYPE_WORDS = { fx: 'FX', drip: 'DRIP', csv: 'CSV', pdf: 'PDF', snaptrade: 'SnapTrade' };

/** Brokerages send types like "BUY" or "STOCK_SPLIT"; shows them as "Buy" and "Stock split". */
export function formatTransactionType(type) {
  const words = String(type || '').trim().toLowerCase().split(/[\s_]+/).filter(Boolean);
  return words
    .map((word, i) => TYPE_WORDS[word] || (i === 0 ? word[0].toUpperCase() + word.slice(1) : word))
    .join(' ');
}
