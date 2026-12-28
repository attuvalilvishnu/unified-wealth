// What an investment really puts money into, which "ETF" alone does not say.
// The order is fixed, so a group keeps its colour whatever its size.
const FOCUS_GROUPS = [
  { key: 'us', label: 'US market' },
  { key: 'growth', label: 'US tech & growth', shortLabel: 'US tech' },
  { key: 'dividend', label: 'Dividend-focused', shortLabel: 'Dividend' },
  { key: 'world', label: 'World & international', shortLabel: 'World' },
  { key: 'canada', label: 'Canadian market', shortLabel: 'Canada' },
  { key: 'company', label: 'Single companies', shortLabel: 'Single' },
  { key: 'crypto', label: 'Crypto' },
  { key: 'bond', label: 'Bonds & GICs', shortLabel: 'Bonds' },
  { key: 'cash', label: 'Cash & savings', shortLabel: 'Cash' },
  { key: 'other', label: 'Other' },
];

const FUNDS = {
  us: 'VFV VOO VTI VUN VSP SPY IVV ITOT SCHB SCHX SPLG SPYM XUS XSP XUU ZSP ZUE HXS TPU SPMO RSP VV IWM IJR IJH',
  growth: 'QQC QQQ QQQM VGT XLK SCHG VUG XQQ ZQQ ZNQ HXQ TEC SMH SOXX IYW FTEC MGK IWF SPYG VOOG ARKK',
  dividend: 'SCHD VDY VYM VIG HDV DGRO DVY SDY SPYD NOBL XEI XDV XDIV CDZ ZDV ZDY VGG XDU XDG DGRW RCD',
  world: 'XEQT VEQT ZEQT HEQT TEQT VGRO XGRO ZGRO HGRO VBAL XBAL ZBAL VCNS XCNS VT ACWI VXUS XAW VXC XWD VEA VWO VIU VEE XEF XEC ZEA ZEM IEFA IEMG EFA EEM VGK',
  canada: 'XIC VCN XIU ZCN HXT VCE XCV XFN ZEB TTP EWC FLCA',
  bond: 'ZAG VAB XBB XSB VSB ZDB BND AGG TLT SGOV BIL IEF SHY VCIT VCSH XSH ZST',
  cash: 'CASH CSAV PSA HISA HSAV CBIL MNY CMR ZMMK UCSH HISU',
  // Follow a single company.
  company: 'YNVD NVDY TSLY YTSL YAAP YAMZ YMSF YGOG YPLT MSTY CONY NVHE',
  crypto: 'BTCC BTCX FBTC IBIT EBIT ETHX ETHH ETHA BTCQ ETHQ GBTC',
};
const FOCUS_BY_FUND = new Map(
  Object.entries(FUNDS).flatMap(([key, symbols]) => symbols.split(' ').map((s) => [s, key]))
);

// For funds that are not listed above; first match wins. Funds that change how the
// money behaves (options, borrowing) stay in "Other" rather than look like a plain index.
const NAME_RULES = [
  [/covered call|yield shares|enhanced|leveraged|inverse|\b[23]x\b|-1x/i, 'other'],
  [/savings|money market|cash management/i, 'cash'],
  [/\bbonds?\b|treasury|fixed income/i, 'bond'],
  [/bitcoin|ethereum|crypto/i, 'crypto'],
  [/dividend/i, 'dividend'],
  [/all-equity|all-world|global|international|emerging markets|developed markets|ex-us|eafe/i, 'world'],
  [/nasdaq[- ]?100|technology|semiconductor/i, 'growth'],
  [/s&p 500 index|s&p 500 etf|total (u\.?s\.? )?stock market|u\.?s\.? total market/i, 'us'],
  [/s&p\/tsx|canada|canadian/i, 'canada'],
];

/** The key of the focus group for a holding. */
export function focusOf({ ticker, assetType, securityName } = {}) {
  const type = String(assetType || '').toLowerCase();
  if (type === 'equity') return 'company';
  if (type === 'crypto') return 'crypto';
  if (type === 'cash') return 'cash';
  if (type === 'bond') return 'bond';
  if (type !== 'etf') return 'other';
  const symbol = String(ticker || '').toUpperCase().replace(/\.(TO|NE|V|CN)$/, '');
  return (
    FOCUS_BY_FUND.get(symbol) ||
    NAME_RULES.find(([pattern]) => pattern.test(securityName || ''))?.[1] ||
    'other'
  );
}

/**
 * Adds holdings up by focus, biggest first. `holdings` need `symbol`, `rawTicker`, `assetType`,
 * `securityName` and `marketValueDisplay`; `cash` is the money waiting in the accounts.
 */
export function buildFocusBreakdown({ holdings = [], cash = 0 } = {}) {
  const groups = FOCUS_GROUPS.map((group, colorIndex) => ({
    ...group,
    colorIndex,
    value: 0,
    symbols: [],
  }));
  const byKey = new Map(groups.map((group) => [group.key, group]));
  const sorted = [...holdings].sort((a, b) => b.marketValueDisplay - a.marketValueDisplay);
  for (const holding of sorted) {
    if (!(holding.marketValueDisplay > 0)) continue;
    const label = holding.focusLabel || holding.symbol;
    // A fund whose statement gives its mix (a group plan's): split by what each part puts into
    const mix = (holding.assetMix || []).filter((part) => part.pct > 0 && byKey.has(part.focus));
    const mixTotal = mix.reduce((sum, part) => sum + part.pct, 0);
    if (mixTotal > 0) {
      for (const part of mix) {
        const group = byKey.get(part.focus);
        group.value += (holding.marketValueDisplay * part.pct) / mixTotal;
        if (!group.symbols.includes(label)) group.symbols.push(label);
      }
      continue;
    }
    const group = byKey.get(focusOf({ ...holding, ticker: holding.rawTicker }));
    group.value += holding.marketValueDisplay;
    group.symbols.push(label);
  }
  if (cash > 0) {
    byKey.get('cash').value += cash;
    byKey.get('cash').symbols.push('cash in accounts');
  }
  const total = groups.reduce((sum, group) => sum + group.value, 0);
  return groups
    .filter((group) => group.value > 0)
    .sort((a, b) => b.value - a.value)
    .map((group) => ({ ...group, share: group.value / total }));
}
