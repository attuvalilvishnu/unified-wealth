import { fetchDailyCloses } from '@/lib/market/instrumentMarketData';
import { buildValueHistory } from './valueHistory';

export const REBUILT_SOURCE = 'rebuilt';
// Estimates this app made itself; a rebuild replaces them.
const REPLACED_SOURCES = ['tx_backfill', REBUILT_SOURCE];
const REFRESH_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const PRICE_REQUESTS_AT_ONCE = 5;

const dayOf = (date) => String(date || '').slice(0, 10);

/** Closing prices per ticker; a ticker is left out when the market price is another instrument's. */
async function loadPrices({ accounts, holdings, transactions, since }) {
  const cryptoAccounts = new Set(
    accounts.filter((a) => String(a.accountType || '').toUpperCase() === 'CRYPTO').map((a) => a.id)
  );
  const symbols = new Map();
  for (const item of [...transactions, ...holdings]) {
    if (!item.ticker) continue;
    const isCrypto = item.assetType === 'Crypto' || cryptoAccounts.has(item.accountId);
    symbols.set(item.ticker, isCrypto ? `${item.ticker}-CAD` : item.ticker.replace(/\.VN$/i, '.V'));
  }
  const prices = {};
  const queue = [...symbols];
  const worker = async () => {
    while (queue.length > 0) {
      const [ticker, symbol] = queue.shift();
      const result = await fetchDailyCloses(symbol, since);
      if (!result?.history?.length) continue;
      const held = holdings.find((h) => h.ticker === ticker && Number(h.currentPrice) > 0);
      const latest = result.history[result.history.length - 1].close;
      const isSameInstrument =
        !held ||
        held.currency !== result.currency ||
        Math.abs(latest / Number(held.currentPrice) - 1) < 0.25;
      if (isSameInstrument) prices[ticker] = result;
    }
  };
  await Promise.all(Array.from({ length: PRICE_REQUESTS_AT_ONCE }, worker));
  return { prices, requested: symbols.size };
}

/**
 * Fills the days before the first recorded value with weekly values rebuilt from the brokerages'
 * transactions. Days the app recorded itself are never changed. Runs at most once a week.
 */
export async function refreshRebuiltHistory({
  supabase,
  userId,
  accounts,
  holdings,
  transactions,
  fxRate,
}) {
  if (!(fxRate > 0) || transactions.length === 0) return 0;

  const { data: latestRebuilt, error: readError } = await supabase
    .from('portfolio_snapshots')
    .select('created_at')
    .eq('user_id', userId)
    .eq('snapshot_source', REBUILT_SOURCE)
    .order('created_at', { ascending: false })
    .limit(1);
  if (readError) return 0;
  const rebuiltAt = Date.parse(latestRebuilt?.[0]?.created_at || '');
  if (Date.now() - rebuiltAt < REFRESH_AFTER_MS) return 0;

  const { data: firstRecorded, error: recordedError } = await supabase
    .from('portfolio_snapshots')
    .select('snapshot_date')
    .eq('user_id', userId)
    .not('snapshot_source', 'in', `(${[...REPLACED_SOURCES, 'snaptrade_history'].join(',')})`)
    .order('snapshot_date', { ascending: true })
    .limit(1);
  const recordedFrom = firstRecorded?.[0]?.snapshot_date;
  if (recordedError || !recordedFrom) return 0;

  const since = transactions.map((tx) => dayOf(tx.transactionDate)).filter(Boolean).sort()[0];
  if (!since || since >= recordedFrom) return 0;

  const [{ prices, requested }, fx] = await Promise.all([
    loadPrices({ accounts, holdings, transactions, since }),
    fetchDailyCloses('USDCAD=X', since),
  ]);
  // Too few prices means the price service is down; keep what is stored and try at the next sync.
  if (!fx?.history?.length || Object.keys(prices).length < requested * 0.7) return 0;

  const today = new Date().toISOString().slice(0, 10);
  const rows = buildValueHistory({
    accounts,
    holdings,
    transactions,
    prices,
    fxHistory: fx.history,
    fxRate,
    endDate: today,
  })
    .filter((point) => point.date < recordedFrom && point.valueCad > 0)
    .map((point) => ({
      user_id: userId,
      total_value_cad: Number(point.valueCad.toFixed(2)),
      total_value_usd: Number((point.valueCad / point.fxRate).toFixed(2)),
      total_invested_cad: null,
      total_cash_cad: null,
      net_deposits_cad: Number(point.netDepositsCad.toFixed(2)),
      fx_rate_used: Number(point.fxRate.toFixed(6)),
      snapshot_source: REBUILT_SOURCE,
      snapshot_date: point.date,
    }));
  if (rows.length === 0) return 0;

  const { error: deleteError } = await supabase
    .from('portfolio_snapshots')
    .delete()
    .eq('user_id', userId)
    .in('snapshot_source', REPLACED_SOURCES);
  if (deleteError) return 0;
  const { error: insertError } = await supabase
    .from('portfolio_snapshots')
    .upsert(rows, { onConflict: 'user_id,snapshot_date', ignoreDuplicates: true });
  return insertError ? 0 : rows.length;
}
