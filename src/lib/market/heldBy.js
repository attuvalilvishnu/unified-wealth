import { bareTicker, fetchFullHoldings } from '@/lib/market/fundHoldings';

/**
 * Major ETFs whose full holdings can be read (Vanguard, iShares and the SEC), for "ETFs that hold
 * this stock". `symbol` is the fund's page in the app.
 */
export const MAJOR_FUNDS = [
  // Canada: all-in-one portfolios
  { symbol: 'XEQT.TO', name: 'iShares Core Equity ETF Portfolio' },
  { symbol: 'VEQT.TO', name: 'Vanguard All-Equity ETF Portfolio' },
  { symbol: 'VGRO.TO', name: 'Vanguard Growth ETF Portfolio' },
  { symbol: 'VBAL.TO', name: 'Vanguard Balanced ETF Portfolio' },
  // Canada: by market
  // Vanguard's own list for VFV carries no date and trails; it tracks the S&P 500 as VOO does,
  // so VOO's dated SEC report stands for it
  { symbol: 'VFV.TO', name: 'Vanguard S&P 500 Index ETF', sameAs: 'VOO' },
  { symbol: 'VUN.TO', name: 'Vanguard U.S. Total Market Index ETF' },
  { symbol: 'VCN.TO', name: 'Vanguard FTSE Canada All Cap Index ETF' },
  { symbol: 'VCE.TO', name: 'Vanguard FTSE Canada Index ETF' },
  { symbol: 'VDY.TO', name: 'Vanguard FTSE Canadian High Dividend Yield Index ETF' },
  { symbol: 'VIU.TO', name: 'Vanguard FTSE Developed All Cap ex North America Index ETF' },
  { symbol: 'VEE.TO', name: 'Vanguard FTSE Emerging Markets All Cap Index ETF' },
  // US: broad market
  { symbol: 'VOO', name: 'Vanguard S&P 500 ETF' },
  { symbol: 'IVV', name: 'iShares Core S&P 500 ETF' },
  { symbol: 'VTI', name: 'Vanguard Total Stock Market ETF' },
  { symbol: 'ITOT', name: 'iShares Core S&P Total U.S. Stock Market ETF' },
  { symbol: 'SCHX', name: 'Schwab U.S. Large-Cap ETF' },
  { symbol: 'QQQ', name: 'Invesco QQQ Trust' },
  { symbol: 'IWM', name: 'iShares Russell 2000 ETF' },
  { symbol: 'IJH', name: 'iShares Core S&P Mid-Cap ETF' },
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
  // Outside North America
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
        ...(fund.sameAs ? { sameAs: fund.sameAs } : {}),
      });
    }
  }
  for (const rows of Object.values(index)) rows.sort((a, b) => b.weightPct - a.weightPct);
  return index;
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
      const list = await fetchFullHoldings(fund.sameAs || fund.symbol, { preferSec: true }).catch(
        () => null,
      );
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
