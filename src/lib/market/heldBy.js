import { bareTicker, fetchFullHoldings } from '@/lib/market/fundHoldings';
import { fetchTopHoldings } from '@/lib/market/instrumentMarketData';

/**
 * Major ETFs whose full holdings can be read (Vanguard, iShares and the SEC), for "ETFs that hold
 * this stock". `symbol` is the fund's page in the app.
 */
export const MAJOR_FUNDS = [
  // Canada: all-in-one portfolios
  { symbol: 'XEQT.TO', name: 'iShares Core Equity ETF Portfolio' },
  { symbol: 'XGRO.TO', name: 'iShares Core Growth ETF Portfolio' },
  { symbol: 'XBAL.TO', name: 'iShares Core Balanced ETF Portfolio' },
  { symbol: 'VEQT.TO', name: 'Vanguard All-Equity ETF Portfolio' },
  { symbol: 'VGRO.TO', name: 'Vanguard Growth ETF Portfolio' },
  { symbol: 'VBAL.TO', name: 'Vanguard Balanced ETF Portfolio' },
  // Canada: Canadian stocks
  { symbol: 'XIC.TO', name: 'iShares Core S&P/TSX Capped Composite Index ETF' },
  { symbol: 'XIU.TO', name: 'iShares S&P/TSX 60 Index ETF' },
  { symbol: 'VCN.TO', name: 'Vanguard FTSE Canada All Cap Index ETF' },
  { symbol: 'VCE.TO', name: 'Vanguard FTSE Canada Index ETF' },
  { symbol: 'ZCN.TO', name: 'BMO S&P/TSX Capped Composite Index ETF', topOnly: true },
  { symbol: 'VDY.TO', name: 'Vanguard FTSE Canadian High Dividend Yield Index ETF' },
  { symbol: 'XDV.TO', name: 'iShares Canadian Select Dividend Index ETF' },
  { symbol: 'XDIV.TO', name: 'iShares Core MSCI Canadian Quality Dividend Index ETF' },
  { symbol: 'ZDV.TO', name: 'BMO Canadian Dividend ETF', topOnly: true },
  // Canada: US stocks
  { symbol: 'VFV.TO', name: 'Vanguard S&P 500 Index ETF' },
  { symbol: 'XUS.TO', name: 'iShares Core S&P 500 Index ETF' },
  { symbol: 'ZSP.TO', name: 'BMO S&P 500 Index ETF', topOnly: true },
  { symbol: 'VUN.TO', name: 'Vanguard U.S. Total Market Index ETF' },
  { symbol: 'XUU.TO', name: 'iShares Core S&P U.S. Total Market Index ETF' },
  { symbol: 'XQQU.TO', name: 'iShares NASDAQ 100 Index ETF' },
  { symbol: 'ZQQ.TO', name: 'BMO Nasdaq 100 Equity Hedged to CAD Index ETF', topOnly: true },
  // Canada: the world
  { symbol: 'XAW.TO', name: 'iShares Core MSCI All Country World ex Canada Index ETF' },
  { symbol: 'XEF.TO', name: 'iShares Core MSCI EAFE IMI Index ETF' },
  { symbol: 'ZEA.TO', name: 'BMO MSCI EAFE Index ETF', topOnly: true },
  { symbol: 'VIU.TO', name: 'Vanguard FTSE Developed All Cap ex North America Index ETF' },
  { symbol: 'XEC.TO', name: 'iShares Core MSCI Emerging Markets IMI Index ETF' },
  { symbol: 'VEE.TO', name: 'Vanguard FTSE Emerging Markets All Cap Index ETF' },
  // US: broad market
  { symbol: 'SPY', name: 'SPDR S&P 500 ETF Trust' },
  { symbol: 'VOO', name: 'Vanguard S&P 500 ETF' },
  { symbol: 'IVV', name: 'iShares Core S&P 500 ETF' },
  { symbol: 'VTI', name: 'Vanguard Total Stock Market ETF' },
  { symbol: 'ITOT', name: 'iShares Core S&P Total U.S. Stock Market ETF' },
  { symbol: 'SCHX', name: 'Schwab U.S. Large-Cap ETF' },
  { symbol: 'QQQ', name: 'Invesco QQQ Trust' },
  { symbol: 'DIA', name: 'SPDR Dow Jones Industrial Average ETF Trust' },
  { symbol: 'MDY', name: 'SPDR S&P MidCap 400 ETF Trust' },
  { symbol: 'IJH', name: 'iShares Core S&P Mid-Cap ETF' },
  { symbol: 'IWM', name: 'iShares Russell 2000 ETF' },
  // US: growth and dividends
  { symbol: 'VUG', name: 'Vanguard Growth ETF' },
  { symbol: 'IWF', name: 'iShares Russell 1000 Growth ETF' },
  { symbol: 'SCHG', name: 'Schwab U.S. Large-Cap Growth ETF' },
  { symbol: 'VIG', name: 'Vanguard Dividend Appreciation ETF' },
  { symbol: 'VYM', name: 'Vanguard High Dividend Yield ETF' },
  { symbol: 'SCHD', name: 'Schwab U.S. Dividend Equity ETF' },
  { symbol: 'DGRO', name: 'iShares Core Dividend Growth ETF' },
  // US: sectors
  { symbol: 'VGT', name: 'Vanguard Information Technology ETF' },
  { symbol: 'XLK', name: 'Technology Select Sector SPDR Fund' },
  { symbol: 'SMH', name: 'VanEck Semiconductor ETF' },
  { symbol: 'SOXX', name: 'iShares Semiconductor ETF' },
  { symbol: 'XLF', name: 'Financial Select Sector SPDR Fund' },
  { symbol: 'XLV', name: 'Health Care Select Sector SPDR Fund' },
  { symbol: 'XLE', name: 'Energy Select Sector SPDR Fund' },
  { symbol: 'XLY', name: 'Consumer Discretionary Select Sector SPDR Fund' },
  { symbol: 'XLC', name: 'Communication Services Select Sector SPDR Fund' },
  { symbol: 'XLI', name: 'Industrial Select Sector SPDR Fund' },
  { symbol: 'XLP', name: 'Consumer Staples Select Sector SPDR Fund' },
  // US: outside North America
  { symbol: 'VXUS', name: 'Vanguard Total International Stock ETF' },
  { symbol: 'IEMG', name: 'iShares Core MSCI Emerging Markets ETF' },
  { symbol: 'EFA', name: 'iShares MSCI EAFE ETF' },
];

const DAY = 24 * 60 * 60 * 1000;
const AT_ONCE = 8;

/** A stock's key in the index: the bare ticker, a class written any way (BRK.B, BRK-B, BRK B). */
export function stockKey(symbol) {
  return bareTicker(symbol).replace(/[^A-Z0-9]/g, '');
}

/**
 * The index from funds' holdings: { KEY: [{ fund, name, weightPct, asOf, source }] }, each
 * stock's funds by weight, biggest first. `lists` is [{ fund, list }] with each fund's holdings
 * as fetchFullHoldings gives them (a missing list is skipped).
 */
export function buildHeldByIndex(lists) {
  const index = {};
  for (const { fund, list } of lists) {
    if (!list?.holdings?.length) continue;
    // A stock can come twice in one fund (two lines, or read through a fund it holds): one row
    const inFund = new Map();
    for (const row of list.holdings) {
      if (!row.symbol || !(row.weightPct > 0)) continue;
      const key = stockKey(row.symbol);
      if (!key) continue;
      inFund.set(key, (inFund.get(key) || 0) + row.weightPct);
    }
    for (const [key, weightPct] of inFund) {
      (index[key] ||= []).push({
        fund: fund.symbol,
        name: fund.name,
        weightPct,
        asOf: list.asOf || null,
        source: list.source || null,
        ...(list.topOnly ? { topOnly: true } : {}),
      });
    }
  }
  for (const rows of Object.values(index)) rows.sort((a, b) => b.weightPct - a.weightPct);
  return index;
}

/** A fund's latest top 10 from Yahoo, as a holdings list (its company's own list cannot be read). */
async function readTopTen(symbol) {
  const rows = await fetchTopHoldings(symbol).catch(() => []);
  if (!rows.length) return null;
  return { source: 'Yahoo Finance (top 10)', asOf: null, topOnly: true, holdings: rows };
}

let saved = null;
let pending = null;

/** Every major fund's holdings, read a few at a time, as { fund, list }. */
async function readAll() {
  const out = [];
  const queue = [...MAJOR_FUNDS];
  const worker = async () => {
    while (queue.length) {
      const fund = queue.shift();
      const list = fund.topOnly
        ? await readTopTen(fund.symbol)
        : // No full list published (Vanguard Canada, say): its top 10
          ((await fetchFullHoldings(fund.symbol).catch(() => null)) ?? (await readTopTen(fund.symbol)));
      out.push({ fund, list });
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return out;
}

/**
 * The major ETFs that hold a stock: { funds: [...], checked, readable }, read once a day.
 * `checked` is how many funds were looked through, `readable` how many lists could be read.
 */
export async function fundsHolding(symbol) {
  if (!saved || Date.now() - saved.at > DAY) {
    pending ||= readAll()
      .then((lists) => {
        saved = {
          at: Date.now(),
          index: buildHeldByIndex(lists),
          readable: lists.filter((l) => l.list?.holdings?.length).length,
        };
        return saved;
      })
      .finally(() => {
        pending = null;
      });
    await pending;
  }
  return {
    funds: saved.index[stockKey(symbol)] || [],
    checked: MAJOR_FUNDS.length,
    readable: saved.readable,
  };
}
