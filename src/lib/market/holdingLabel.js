/**
 * What to call a fund's holding in a list. Asian markets list stocks by number (000660 is SK
 * Hynix in Seoul, 2330 is TSMC), which says nothing to a reader: those show by name instead.
 */
export function shownTicker(row) {
  const ticker = String(row?.symbol || '').trim();
  if (!ticker || /^\d+$/.test(ticker)) return null;
  return ticker;
}

/** The bold title (the ticker, else the name) and the name under it when the ticker is shown. */
export function holdingLabel(row) {
  const ticker = shownTicker(row);
  return {
    title: ticker || row?.name || '',
    name: ticker && row?.name && row.name !== ticker ? row.name : null,
  };
}
