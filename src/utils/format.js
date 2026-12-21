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
