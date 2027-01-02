import { createAdminClient } from '@/lib/supabase/admin';
import { fetchInstrumentProfiles } from './instrumentMarketData';

/**
 * What the portfolio screens need about each holding, from live sources only: its sector mix and
 * top holdings (the fund_details table first, read from the fund company or checked by the
 * admin; else Yahoo), its MER and dividend yield (the fund company's reader first, else Yahoo),
 * and its type, sector and category (Yahoo). Keyed by
 * the symbols asked for, upper case. Nothing here is hardcoded: a value no source has is left out.
 */

const has = (list) => Array.isArray(list) && list.length > 0;

/** The fund_details values of these symbols (a bare Canadian symbol also finds its .TO row). */
async function tableValuesOf(symbols) {
  const admin = createAdminClient();
  if (!admin || symbols.length === 0) return {};
  const wanted = [...new Set(symbols.flatMap((s) => (/\.[A-Z]+$/.test(s) ? [s] : [s, `${s}.TO`])))];
  const { data, error } = await admin.from('fund_details').select('symbol, data, status').in('symbol', wanted);
  if (error || !Array.isArray(data)) return {};
  // readKeys: the values the fund company's reader filled
  const bySymbol = Object.fromEntries(
    data.map((row) => [row.symbol, { ...(row.data || {}), readKeys: row.status === 'no_reader' ? [] : row.data?.autoFields || [] }])
  );
  return Object.fromEntries(symbols.map((s) => [s, bySymbol[s] || bySymbol[`${s}.TO`] || null]).filter(([, v]) => v));
}

/** { SYMBOL: { type, sector, category, merPct, dividendYieldPct, sectorAllocation, topHoldings } } */
export async function getFundProfiles(rawSymbols = []) {
  const symbols = [...new Set(rawSymbols.map((s) => String(s || '').trim().toUpperCase()))].filter(Boolean).slice(0, 60);
  if (symbols.length === 0) return {};
  const [yahoo, table] = await Promise.all([
    fetchInstrumentProfiles(symbols).catch(() => ({})),
    tableValuesOf(symbols).catch(() => ({})),
  ]);
  const out = {};
  for (const symbol of symbols) {
    const live = yahoo[symbol] || {};
    const kept = table[symbol] || {};
    // The table's top holdings only when they name their stocks (some fund files list names only)
    const read = (key) => (kept.readKeys || []).includes(key) && Number.isFinite(kept[key]);
    const keptTop = has(kept.topHoldings) && kept.topHoldings.some((h) => h?.symbol) ? kept.topHoldings : null;
    out[symbol] = {
      type: live.type || null,
      sector: live.sector || null,
      category: live.category || null,
      // The fund company's figure first, when its reader gave one
      merPct: read('merPct') ? kept.merPct : (live.merPct ?? (Number.isFinite(kept.merPct) ? kept.merPct : null)),
      dividendYieldPct: read('dividendYieldPct') ? kept.dividendYieldPct : (live.dividendYieldPct ?? null),
      sectorAllocation: has(kept.sectorAllocation) ? kept.sectorAllocation : live.sectorAllocation || [],
      topHoldings: keptTop || live.topHoldings || [],
    };
  }
  return out;
}
