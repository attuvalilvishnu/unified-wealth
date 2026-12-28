/**
 * Older funds that follow the same index as a younger one, to look back past the younger one's
 * start: the same holdings, so close to what it would have done, if not exact (fees, currency
 * hedging and cash-flow timing differ). Each is a list of [symbol, share]; a share of 1 is one
 * fund, several make the index the younger one is built from.
 *
 * Index sources: the funds' own fact sheets (Invesco QQQM/QQC, iShares XEQT, Vanguard VFV/VEQT).
 */
const NASDAQ_100 = [['QQQ', 1]];
const SP_500 = [['SPY', 1]];

export const STAND_INS = {
  // Nasdaq-100
  QQQM: NASDAQ_100,
  'QQC.TO': NASDAQ_100,
  'HXQ.TO': NASDAQ_100,
  // S&P 500, in Canadian dollars, not hedged
  'VFV.TO': SP_500,
  'XUS.TO': SP_500,
  'ZSP.TO': SP_500,
  'HXS.TO': SP_500,
  VOO: SP_500,
  IVV: SP_500,
  SPLG: SP_500,
  // All-equity funds of funds: their parts at the fund's target weights, each an older fund on
  // the same market (Canada, the US, developed markets abroad, emerging markets)
  'XEQT.TO': [
    ['XIC.TO', 0.25],
    ['ITOT', 0.45],
    ['EFA', 0.25],
    ['EEM', 0.05],
  ],
  'VEQT.TO': [
    ['XIC.TO', 0.3],
    ['VTI', 0.43],
    ['EFA', 0.2],
    ['EEM', 0.07],
  ],
  // A covered-call fund on one stock: the stock itself, without the option income it trades
  // its gains for, so only a rough match
  'YNVD.NE': [['NVDA', 1]],
};

/** The stand-in for a security, or null: [{ symbol, share }]. */
export function standInFor(symbol) {
  const parts = STAND_INS[String(symbol || '').toUpperCase()];
  return parts ? parts.map(([s, share]) => ({ symbol: s, share })) : null;
}

/** How a stand-in reads in a sentence: 'QQQ', or 'XIC, ITOT, EFA and EEM'. */
export function standInName(parts) {
  const names = parts.map((p) => p.symbol.replace(/\.(TO|NE)$/, ''));
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
}
