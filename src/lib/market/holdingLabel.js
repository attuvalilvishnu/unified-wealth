/**
 * What to call a fund's holding in a list. Asian markets list stocks by number (000660 is SK
 * Hynix in Seoul, 2330 is TSMC, 2603.TW with its market), which says nothing to a reader: those
 * show by name instead.
 */
export function shownTicker(row) {
  const ticker = String(row?.symbol || '').trim();
  if (!ticker || /^\d+(\.[A-Z]{1,4})?$/i.test(ticker)) return null;
  return ticker;
}

const SMALL_WORDS = new Set(['OF', 'AND', 'THE', 'DE', 'DU', 'DES', 'LA', 'LE', 'FOR', 'IN', 'ON']);

/**
 * A name as people write it: fund files often give names in capitals (BANK OF MONTREAL) and SEC
 * ones end in "/The" or a state (Coca-Cola Co/The). Capitals become Bank of Montreal; a word that
 * is the ticker, has no vowel (CIBC aside, BHP, TD) or a digit, or is one letter, stays as it is.
 */
export function readableName(name, ticker = '') {
  let text = String(name || '')
    .trim()
    .replace(/\/(THE|[A-Z]{2})$/i, '')
    .trim();
  if (!text || /[a-z]/.test(text)) return text;
  const own = String(ticker || '').toUpperCase();
  text = text
    .split(/(\s+|-)/)
    .map((word, i) => {
      if (!/[A-Z]/.test(word)) return word;
      const bare = word.replace(/[^A-Z0-9]/g, '');
      if (bare === 'LTD') return word.replace('LTD', 'Ltd');
      if (word.includes('&')) return word; // AT&T, S&P
      if (bare === own || bare.length <= 1 || /\d/.test(bare) || !/[AEIOUY]/.test(bare))
        return word;
      if (i > 0 && SMALL_WORDS.has(bare)) return word.toLowerCase();
      return word.charAt(0) + word.slice(1).toLowerCase();
    })
    .join('');
  return text;
}

/** The bold title (the ticker, else the name) and the name under it when the ticker is shown. */
export function holdingLabel(row) {
  const ticker = shownTicker(row);
  const name = readableName(row?.name, row?.symbol);
  return {
    title: ticker || name || '',
    name: ticker && name && name !== ticker ? name : null,
  };
}
