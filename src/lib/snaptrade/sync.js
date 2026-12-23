import { getLatestUsdToCadRate } from '../currency/fx';
import { convertCurrency } from '../portfolio/calculator';
import { isDividendTransaction } from '../portfolio/dividends';
import { mapAccountRow } from '../portfolio/snapshots';
import { sendPushToUser } from '../push/sendPush';
import { createAdminClient } from '../supabase/admin';
import { formatCurrency, formatSymbol, getAccountDisplayName } from '@/utils/format';
import { createSnapTradeClient } from './client';
import {
  mapAuthorizationToConnection,
  mapSnapTradeAccount,
  mapSnapTradeActivity,
  mapSnapTradeOrder,
  mapSnapTradePosition,
} from './mapper';
import { compareTradesSince, findNewTrades, tradeMessage } from './tradeAlerts';

const tradeKey = (row) =>
  [
    row.transaction_date,
    row.ticker || '',
    row.transaction_type,
    Math.abs(Number(row.quantity || 0)).toFixed(4),
  ].join('|');

/** The notification for new deposits or dividends: [{ amount, currency, symbol }]. */
export function moneyInMessage(kind, items, accountLabel) {
  const totals = new Map();
  for (const { amount, currency } of items) {
    totals.set(currency, (totals.get(currency) || 0) + amount);
  }
  const total = Array.from(
    totals,
    ([currency, amount]) => `+${formatCurrency(amount, currency, { showCode: totals.size > 1 })}`
  ).join(' and ');
  if (kind === 'deposits') {
    return {
      title: items.length === 1 ? 'Deposit Received' : `${items.length} Deposits Received`,
      body:
        items.length === 1
          ? `${total} deposited into ${accountLabel}`
          : `${total} deposited across your accounts`,
      url: '/transactions',
    };
  }
  const symbols = Array.from(new Set(items.map((item) => item.symbol).filter(Boolean)));
  const from = symbols.length > 3 ? `${symbols.slice(0, 3).join(', ')} and more` : symbols.join(', ');
  return {
    title: items.length === 1 ? 'Dividend Received' : `${items.length} Dividends Received`,
    body: `${total}${from ? ` from ${from}` : ''}${items.length === 1 ? ` in ${accountLabel}` : ''}`,
    url: '/dividends',
  };
}

/**
 * A filled order is stored straight away, and the brokerage reports the same trade again
 * once it settles. Returns the ids of stored orders that a settled trade has replaced.
 */
export function findSettledOrderIds(orderRows = [], settledRows = []) {
  const settledCounts = new Map();
  for (const row of settledRows) {
    const key = tradeKey(row);
    settledCounts.set(key, (settledCounts.get(key) || 0) + 1);
  }
  const ids = [];
  for (const row of orderRows) {
    const key = tradeKey(row);
    const left = settledCounts.get(key) || 0;
    if (left > 0) {
      settledCounts.set(key, left - 1);
      ids.push(row.id);
    }
  }
  return ids;
}

async function removeSettledOrders({ supabase, userId, accountId, settledRows }) {
  const { data: orderRows, error } = await supabase
    .from('transactions')
    .select('id, transaction_date, ticker, transaction_type, quantity')
    .eq('user_id', userId)
    .eq('account_id', accountId)
    .eq('source', 'snaptrade')
    .like('external_transaction_id', 'order:%');
  if (error) return;
  const ids = findSettledOrderIds(orderRows || [], settledRows);
  if (ids.length > 0) {
    await supabase.from('transactions').delete().eq('user_id', userId).in('id', ids);
  }
}

/** The new trades in `rows`, which are not saved yet; none when that cannot be checked. */
async function listNewTrades({ supabase, userId, accountId, rows }) {
  if (findNewTrades(rows, []).length === 0) return [];
  try {
    const { data, error } = await supabase
      .from('transactions')
      .select('dedup_hash, external_transaction_id, transaction_date, ticker, transaction_type, quantity')
      .eq('user_id', userId)
      .eq('account_id', accountId)
      .in('transaction_type', ['BUY', 'SELL'])
      .gte('transaction_date', compareTradesSince());
    return error || !Array.isArray(data) ? [] : findNewTrades(rows, data);
  } catch {
    return [];
  }
}

export async function resolveSnapTradeAuthParams({ userId, snaptrade } = {}) {
  if (!userId) {
    throw new Error('User ID is required for SnapTrade.');
  }

  const admin = createAdminClient();
  if (!admin) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for SnapTrade.');
  }

  const { data: existing } = await admin
    .from('snaptrade_users')
    .select('snaptrade_user_id, snaptrade_user_secret')
    .eq('user_id', userId)
    .maybeSingle();

  if (existing?.snaptrade_user_id && existing?.snaptrade_user_secret) {
    return {
      userId: existing.snaptrade_user_id,
      userSecret: existing.snaptrade_user_secret,
    };
  }

  let regRes;
  try {
    regRes = await snaptrade.authentication.registerSnapTradeUser({ userId });
  } catch (err) {
    const body = err?.responseBody ?? err?.response?.data;
    const msg =
      (typeof body === 'string' ? body : body?.detail || body?.message || '') ||
      err?.message ||
      '';
    if (msg.toLowerCase().includes('already exist')) {
      const fallbackUserId = `${userId}-${Date.now().toString(36)}`;
      regRes = await snaptrade.authentication.registerSnapTradeUser({ userId: fallbackUserId });
    } else {
      throw err;
    }
  }
  const snapUserId = regRes?.data?.userId || userId;
  const userSecret = regRes?.data?.userSecret;
  if (!userSecret) {
    throw new Error('SnapTrade did not return a userSecret during user registration.');
  }

  const { error: upsertErr } = await admin.from('snaptrade_users').upsert(
    {
      user_id: userId,
      snaptrade_user_id: snapUserId,
      snaptrade_user_secret: userSecret,
    },
    { onConflict: 'user_id' }
  );

  if (upsertErr) {
    throw new Error(`Failed saving SnapTrade user credentials: ${upsertErr.message}`);
  }

  return { userId: snapUserId, userSecret };
}

export async function createBrokeragePortalUrl({
  snaptrade = createSnapTradeClient(),
  userId = null,
  reconnectConnectionId = null,
  customRedirect = null,
  // SnapTrade's code for one brokerage, to open its connect screen straight to it
  broker = null,
} = {}) {
  const authParams = await resolveSnapTradeAuthParams({ userId, snaptrade });
  const params = {
    ...authParams,
    connectionType: 'read',
  };
  if (reconnectConnectionId) {
    params.reconnect = reconnectConnectionId;
  }
  if (customRedirect) {
    params.customRedirect = customRedirect;
  }
  if (broker) {
    params.broker = broker;
  }

  const response = await snaptrade.authentication.loginSnapTradeUser(params);
  const redirectURI = response?.data?.redirectURI;

  if (!redirectURI) {
    throw new Error('SnapTrade did not return a connection portal URL.');
  }

  return redirectURI;
}

export async function syncSnapTradePortfolio({
  supabase,
  userId,
  snaptrade = createSnapTradeClient(),
}) {
  const nowIso = new Date().toISOString();
  const warnings = [];
  // Missing extras that do not affect balances, holdings or transactions.
  const notices = [];
  const authParams = await resolveSnapTradeAuthParams({ userId, snaptrade });

  // 1. Sync Brokerage Authorizations
  const authResponse = await snaptrade.connections.listBrokerageAuthorizations(
    Object.keys(authParams).length ? authParams : undefined
  );
  const authorizations = Array.isArray(authResponse?.data) ? authResponse.data : [];

  const connectionIdMap = new Map();
  const connectionBrokerageMap = new Map();

  for (const auth of authorizations) {
    const connPayload = mapAuthorizationToConnection(auth, userId, nowIso);
    const { data: upsertedConn, error: connErr } = await supabase
      .from('brokerage_connections')
      .upsert(connPayload, { onConflict: 'user_id,external_connection_id' })
      .select('id, external_connection_id, brokerage_name')
      .single();

    if (connErr) {
      warnings.push(`Failed saving connection ${connPayload.brokerage_name}: ${connErr.message}`);
    } else if (upsertedConn) {
      connectionIdMap.set(auth.id, upsertedConn.id);
      connectionBrokerageMap.set(auth.id, upsertedConn.brokerage_name);
    }
  }

  // 2. Fetch all accounts
  const accountsResponse = await snaptrade.accountInformation.listAllUserAccounts(
    Object.keys(authParams).length ? authParams : undefined
  );
  const rawAccounts = Array.isArray(accountsResponse?.data?.results)
    ? accountsResponse.data.results
    : Array.isArray(accountsResponse?.data)
      ? accountsResponse.data
      : [];

  let accountsSynced = 0;
  let holdingsSynced = 0;
  let transactionsSynced = 0;
  const newDeposits = [];
  const newDividends = [];
  const newTrades = [];
  const accountLabels = new Map();
  const accountHistories = [];

  // Messages use the names shown in the app, not the brokerage's own.
  const { data: savedNames } = await supabase
    .from('investment_accounts')
    .select('external_account_id, nickname')
    .eq('user_id', userId);
  const nicknames = new Map(
    (Array.isArray(savedNames) ? savedNames : []).map((row) => [row.external_account_id, row.nickname])
  );

  for (const acct of rawAccounts) {
    const acctStatus = String(acct.status || '').trim().toLowerCase();
    if (acctStatus === 'closed' || acctStatus === 'archived' || acctStatus === 'inactive') {
      await supabase
        .from('investment_accounts')
        .delete()
        .eq('user_id', userId)
        .eq('external_account_id', acct.id)
        .eq('sync_source', 'snaptrade');
      continue;
    }

    let balances = null;
    try {
      const balRes = await snaptrade.accountInformation.getAccountBalancesV2({
        ...authParams,
        accountId: acct.id,
      });
      balances = balRes?.data || null;
    } catch (err) {
      if (err?.response?.status === 429) {
        warnings.push(`Rate limit reached: could not update the cash balance of ${nicknames.get(acct.id) || getAccountDisplayName(acct.display_name || acct.id)}.`);
      } else {
        warnings.push(`Could not update the cash balance of ${nicknames.get(acct.id) || getAccountDisplayName(acct.display_name || acct.id)}.`);
      }
    }

    const accountPayload = mapSnapTradeAccount({
      account: acct,
      balances,
      connectionIdMap,
      connectionBrokerageMap,
      userId,
      nowIso,
    });
    const shownName = `${getAccountDisplayName({
      nickname: nicknames.get(acct.id),
      accountType: accountPayload.account_type,
      accountName: accountPayload.account_name,
    })} (${accountPayload.brokerage_name})`;

    if (
      (!acct.kind || acct.kind === 'investment') &&
      String(accountPayload.brokerage_name || '').toLowerCase() === 'wealthsimple'
    ) {
      if (typeof snaptrade.accountInformation?.getUserAccountReturnRates === 'function') {
        try {
          const returnResponse = await snaptrade.accountInformation.getUserAccountReturnRates({
            ...authParams,
            accountId: acct.id,
            timeframes: 'ALL',
          });
          const allTimeReturn = Array.isArray(returnResponse?.data?.data)
            ? returnResponse.data.data.find(
                (entry) => String(entry?.timeframe || '').toUpperCase() === 'ALL'
              )
            : null;
          const rawReturnPercent = allTimeReturn?.return_percent;
          const returnPercent = Number(rawReturnPercent);

          if (
            allTimeReturn &&
            rawReturnPercent !== null &&
            rawReturnPercent !== undefined &&
            Number.isFinite(returnPercent)
          ) {
            accountPayload.broker_all_time_return_pct = returnPercent;
            accountPayload.broker_return_as_of = allTimeReturn.created_date || nowIso;
          } else {
            notices.push(
              `Broker-reported all-time return unavailable for ${shownName}.`
            );
          }
        } catch (err) {
          const reason =
            err?.response?.status || err?.status
              ? `HTTP ${err.response?.status || err.status}`
              : String(err?.message || 'request failed').slice(0, 160);
          notices.push(
            `Broker-reported all-time return unavailable for ${shownName}: ${reason}.`
          );
        }
      } else {
        notices.push(
          `Broker-reported all-time return endpoint unavailable for ${shownName}.`
        );
      }
    }

    const { data: dbAccount, error: acctErr } = await supabase
      .from('investment_accounts')
      .upsert(accountPayload, { onConflict: 'user_id,external_account_id' })
      .select('id')
      .single();

    if (acctErr || !dbAccount) {
      warnings.push(
        `Failed saving account ${shownName}${acctErr?.message ? `: ${acctErr.message}` : '.'}`
      );
      continue;
    }

    accountsSynced += 1;

    // 3. Sync positions for investment accounts
    if (!acct.kind || acct.kind === 'investment') {
      try {
        const posRes = await snaptrade.accountInformation.getAllAccountPositions({
          ...authParams,
          accountId: acct.id,
        });
        const posList = Array.isArray(posRes?.data?.results)
          ? posRes.data.results
          : Array.isArray(posRes?.data)
            ? posRes.data
            : [];
        const asOf = posRes?.data?.data_freshness?.as_of || nowIso;

        const mappedPositions = posList
          .filter((p) => !p.cash_equivalent && p?.instrument?.kind !== 'cash')
          .map((p) =>
            mapSnapTradePosition({
              position: p,
              dbAccountId: dbAccount.id,
              userId,
              asOf,
            })
          );

        // Replace SnapTrade positions for this account atomically (preserves CSV/manual rows if any)
        await supabase
          .from('holdings')
          .delete()
          .eq('user_id', userId)
          .eq('account_id', dbAccount.id)
          .eq('source', 'snaptrade');

        if (mappedPositions.length > 0) {
          const { error: holdErr } = await supabase
            .from('holdings')
            .upsert(mappedPositions, { onConflict: 'account_id,ticker,currency,source' });

          if (holdErr) {
            warnings.push(`Holdings error for ${shownName}: ${holdErr.message}`);
          } else {
            holdingsSynced += mappedPositions.length;
          }
        }
      } catch (err) {
        warnings.push(
          `Could not update the holdings of ${shownName} (${err?.response?.status || 'error'}).`
        );
      }

      // 4. Sync full historical transactions via pagination + realtime 24h executed orders
      const settledKeys = new Set();
      accountLabels.set(dbAccount.id, shownName);
      try {
        const TX_PAGE_SIZE = 1000;
        const MAX_TX_PAGES = 10;
        let txList = [];
        let offset = 0;

        for (let pageIdx = 0; pageIdx < MAX_TX_PAGES; pageIdx += 1) {
          const txRes = await snaptrade.accountInformation.getAccountTransactions({
            ...authParams,
            accountId: acct.id,
            limit: TX_PAGE_SIZE,
            offset,
          });
          const pageRows = Array.isArray(txRes?.data?.data) ? txRes.data.data : [];
          if (pageRows.length === 0) {
            break;
          }
          txList = txList.concat(pageRows);
          const totalKnown = Number(txRes?.data?.pagination?.total || 0);
          offset += pageRows.length;
          if (totalKnown > 0) {
            if (offset >= totalKnown) break;
          } else if (pageRows.length < TX_PAGE_SIZE) {
            break;
          }
        }

        // Safety fallback: if account exceeds 10,000 rows, explicitly pull full dividend & cashflow history
        let fallbackTxList = [];
        if (txList.length >= TX_PAGE_SIZE * MAX_TX_PAGES) {
          for (const typeFilter of [
            'DIVIDEND,SUBSTITUTE_DIVIDEND,STOCK_DIVIDEND,CAPITAL_GAINS_LONG,CAPITAL_GAINS_SHORT',
            'CONTRIBUTION,WITHDRAWAL,TRANSFER',
          ]) {
            try {
              const filteredRes = await snaptrade.accountInformation.getAccountTransactions({
                ...authParams,
                accountId: acct.id,
                type: typeFilter,
                limit: 1000,
              });
              const filteredRows = Array.isArray(filteredRes?.data?.data)
                ? filteredRes.data.data
                : [];
              if (filteredRows.length > 0) {
                fallbackTxList = fallbackTxList.concat(filteredRows);
              }
            } catch {
              // Optional type-specific safety pull
            }
          }
        }

        if (txList.length > 0 || fallbackTxList.length > 0) {
          const dedupedByHash = new Map();
          const seenExternalIds = new Set();
          const noIdCounts = new Map();

          for (const activity of txList) {
            let mapped = mapSnapTradeActivity({
              activity,
              dbAccountId: dbAccount.id,
              userId,
              occurrenceIndex: 0,
            });
            if (mapped.external_transaction_id) {
              if (seenExternalIds.has(mapped.external_transaction_id)) {
                continue;
              }
              seenExternalIds.add(mapped.external_transaction_id);
            } else {
              const noIdKey = `${mapped.transaction_date}|${mapped.transaction_type}|${
                mapped.ticker || ''
              }|${mapped.quantity}|${mapped.total_amount}|${mapped.currency}`;
              const occurrenceIndex = noIdCounts.get(noIdKey) || 0;
              noIdCounts.set(noIdKey, occurrenceIndex + 1);
              if (occurrenceIndex > 0) {
                mapped = mapSnapTradeActivity({
                  activity,
                  dbAccountId: dbAccount.id,
                  userId,
                  occurrenceIndex,
                });
              }
            }
            if (!dedupedByHash.has(mapped.dedup_hash)) {
              dedupedByHash.set(mapped.dedup_hash, mapped);
            }
          }

          for (const activity of fallbackTxList) {
            const baseMapped = mapSnapTradeActivity({
              activity,
              dbAccountId: dbAccount.id,
              userId,
              occurrenceIndex: 0,
            });
            if (baseMapped.external_transaction_id) {
              if (seenExternalIds.has(baseMapped.external_transaction_id)) {
                continue;
              }
              seenExternalIds.add(baseMapped.external_transaction_id);
            } else {
              const noIdKey = `${baseMapped.transaction_date}|${baseMapped.transaction_type}|${
                baseMapped.ticker || ''
              }|${baseMapped.quantity}|${baseMapped.total_amount}|${baseMapped.currency}`;
              if (noIdCounts.has(noIdKey)) {
                continue;
              }
            }
            if (!dedupedByHash.has(baseMapped.dedup_hash)) {
              dedupedByHash.set(baseMapped.dedup_hash, baseMapped);
            }
          }

          const mappedTx = Array.from(dedupedByHash.values());
          for (const t of mappedTx) {
            settledKeys.add(`${t.transaction_date}|${t.ticker || ''}|${t.transaction_type}`);
          }

          // Detect genuinely new recent deposits/contributions and dividends (within 7 days) for push alerts
          const sevenDaysAgoStr = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
            .toISOString()
            .slice(0, 10);
          const DEPOSIT_TYPES = new Set([
            'DEPOSIT',
            'CONTRIBUTION',
            'INTERNAL_CASH_TRANSFER_IN',
            'INTERNAL_TRANSFER',
            'TRANSFER_IN',
            'CASH_TRANSFER_IN',
            'TRANSFER',
          ]);
          const isDividend = (t) => isDividendTransaction({ transactionType: t.transaction_type });
          const candidates = mappedTx.filter((t) => {
            const type = String(t.transaction_type || '').toUpperCase();
            const desc = String(t.description || '').toUpperCase();
            const isTransferType =
              DEPOSIT_TYPES.has(type) ||
              (desc.includes('INTERNAL') && desc.includes('TRANSFER'));
            return (
              (isTransferType || isDividend(t)) &&
              Number(t.total_amount || 0) > 0 &&
              String(t.transaction_date || '') >= sevenDaysAgoStr
            );
          });
          let newHashes = new Set();
          if (candidates.length > 0) {
            try {
              const txTable = supabase.from('transactions');
              if (typeof txTable?.select === 'function') {
                const { data: existingRows, error: lookupErr } = await txTable
                  .select('dedup_hash')
                  .eq('user_id', userId)
                  .in(
                    'dedup_hash',
                    candidates.map((d) => d.dedup_hash)
                  );
                if (!lookupErr && Array.isArray(existingRows)) {
                  const existingSet = new Set(existingRows.map((r) => r.dedup_hash));
                  newHashes = new Set(
                    candidates
                      .map((d) => d.dedup_hash)
                      .filter((h) => !existingSet.has(h))
                  );
                }
              }
            } catch {
              // Ignore lookup errors so sync never fails
            }
          }

          // The past trades of an account that was only just connected are not news.
          const settledTrades = nicknames.has(acct.id)
            ? await listNewTrades({ supabase, userId, accountId: dbAccount.id, rows: mappedTx })
            : [];

          const TX_BATCH_SIZE = 500;
          let allSaved = true;
          for (let i = 0; i < mappedTx.length; i += TX_BATCH_SIZE) {
            const batch = mappedTx.slice(i, i + TX_BATCH_SIZE);
            const { error: txErr } = await supabase
              .from('transactions')
              .upsert(batch, { onConflict: 'user_id,dedup_hash', ignoreDuplicates: true });

            if (txErr) {
              allSaved = false;
              warnings.push(`Transactions error for ${shownName}: ${txErr.message}`);
            } else {
              transactionsSynced += batch.length;
              if (newHashes.size > 0) {
                for (const row of batch) {
                  if (newHashes.has(row.dedup_hash)) {
                    (isDividend(row) ? newDividends : newDeposits).push({
                      symbol: row.ticker ? formatSymbol(row.ticker) : null,
                      amount: Number(row.total_amount || 0),
                      currency: (row.currency || accountPayload.currency || 'CAD').toUpperCase(),
                      accountId: dbAccount.id,
                    });
                  }
                }
              }
            }
          }

          if (allSaved) {
            newTrades.push(...settledTrades);
            try {
              await removeSettledOrders({
                supabase,
                userId,
                accountId: dbAccount.id,
                settledRows: mappedTx,
              });
            } catch {
              // Cleanup is retried on the next sync
            }
          }
        }
      } catch {
        warnings.push(`Could not update the transactions of ${shownName}.`);
      }

      if (
        typeof snaptrade.accountInformation?.getAllAccountRecentOrders === 'function' ||
        typeof snaptrade.accountInformation?.getAllAccountOrders === 'function'
      ) {
        try {
          let rawOrders = [];
          if (typeof snaptrade.accountInformation?.getAllAccountRecentOrders === 'function') {
            const ordRes = await snaptrade.accountInformation.getAllAccountRecentOrders({
              ...authParams,
              accountId: acct.id,
            });
            rawOrders = Array.isArray(ordRes?.data?.results)
              ? ordRes.data.results
              : Array.isArray(ordRes?.data)
                ? ordRes.data
                : [];
          }
          if (
            rawOrders.length === 0 &&
            typeof snaptrade.accountInformation?.getAllAccountOrders === 'function'
          ) {
            const ordRes = await snaptrade.accountInformation.getAllAccountOrders({
              ...authParams,
              accountId: acct.id,
              state: 'executed',
              days: 7,
            });
            rawOrders = Array.isArray(ordRes?.data?.results)
              ? ordRes.data.results
              : Array.isArray(ordRes?.data)
                ? ordRes.data
                : [];
          }
          const mappedOrders = rawOrders
            .map((order) =>
              mapSnapTradeOrder({
                order,
                dbAccountId: dbAccount.id,
                userId,
                defaultCurrency: accountPayload.currency,
              })
            )
            .filter(
              (o) =>
                o.quantity > 0 &&
                !settledKeys.has(`${o.transaction_date}|${o.ticker || ''}|${o.transaction_type}`)
            );

          if (mappedOrders.length > 0) {
            const orderTrades = nicknames.has(acct.id)
              ? await listNewTrades({ supabase, userId, accountId: dbAccount.id, rows: mappedOrders })
              : [];
            const { error: ordErr } = await supabase
              .from('transactions')
              .upsert(mappedOrders, { onConflict: 'user_id,dedup_hash', ignoreDuplicates: true });
            if (!ordErr) {
              transactionsSynced += mappedOrders.length;
              newTrades.push(...orderTrades);
            }
          }
        } catch {
          // Realtime recent orders optional per brokerage
        }
      }

      // 5. Fetch historical account balance series if supported by SnapTrade
      if (typeof snaptrade.accountInformation?.getAccountBalanceHistory === 'function') {
        try {
          const histRes = await snaptrade.accountInformation.getAccountBalanceHistory({
            ...authParams,
            accountId: acct.id,
          });
          const histList = Array.isArray(histRes?.data?.history) ? histRes.data.history : [];
          if (histList.length > 0) {
            const histCurrency = histRes?.data?.currency || accountPayload.currency || 'CAD';
            const byDate = new Map();
            for (const pt of histList) {
              const d = pt?.date ? String(pt.date).slice(0, 10) : null;
              const v = pt?.total_value !== undefined && pt?.total_value !== null ? Number(pt.total_value) : null;
              if (d && v !== null && Number.isFinite(v)) {
                byDate.set(d, v);
              }
            }
            if (byDate.size > 0) {
              accountHistories.push({ currency: histCurrency, byDate });
            }
          }
        } catch {
          // Historical balance endpoint is optional; skip silently if unsupported
        }
      }
    }
  }

  let historySnapshotsSynced = 0;
  if (accountHistories.length > 0) {
    const resolvedFx = await getLatestUsdToCadRate({ supabase });
    const fxRate = resolvedFx?.rate || null;
    if (fxRate && fxRate > 0) {
      const todayStr = nowIso.slice(0, 10);
      const allDatesSet = new Set();
      for (const h of accountHistories) {
        for (const d of h.byDate.keys()) {
          if (d < todayStr) allDatesSet.add(d);
        }
      }
      const sortedDates = Array.from(allDatesSet).sort();

      if (sortedDates.length > 0) {
        const latestPerAccount = new Array(accountHistories.length).fill(0);
        const snapshotRows = sortedDates.map((dateStr) => {
          let totalCad = 0;
          accountHistories.forEach((h, idx) => {
            if (h.byDate.has(dateStr)) {
              latestPerAccount[idx] =
                convertCurrency(h.byDate.get(dateStr), h.currency, 'CAD', fxRate) || 0;
            }
            totalCad += latestPerAccount[idx];
          });
          const totalUsd = totalCad / fxRate;
          return {
            user_id: userId,
            total_value_cad: Number(totalCad.toFixed(2)),
            total_value_usd: Number(totalUsd.toFixed(2)),
            total_invested_cad: null,
            total_cash_cad: null,
            net_deposits_cad: null,
            fx_rate_used: Number(fxRate.toFixed(6)),
            snapshot_source: 'snaptrade_history',
            snapshot_date: dateStr,
          };
        });

        await supabase
          .from('portfolio_snapshots')
          .delete()
          .eq('user_id', userId)
          .eq('snapshot_source', 'tx_backfill');

        const { error: histErr } = await supabase
          .from('portfolio_snapshots')
          .upsert(snapshotRows, { onConflict: 'user_id,snapshot_date', ignoreDuplicates: true });

        if (!histErr) {
          historySnapshotsSynced = snapshotRows.length;
        }
      }
    }
  }

  for (const [kind, items] of [
    ['deposits', newDeposits],
    ['dividends', newDividends],
  ]) {
    if (items.length === 0) continue;
    try {
      const { data: accountRow } = await supabase
        .from('investment_accounts')
        .select('id, brokerage_name, account_name, account_type, nickname')
        .eq('id', items[0].accountId)
        .eq('user_id', userId)
        .maybeSingle();
      const account = accountRow ? mapAccountRow(accountRow) : null;
      const accountLabel = account
        ? `${account.accountName} (${account.brokerageName})`
        : 'your account';
      await sendPushToUser({ userId, kind, ...moneyInMessage(kind, items, accountLabel) });
    } catch {
      // Never fail sync if push notification fails
    }
  }

  if (newTrades.length > 0) {
    try {
      const message = tradeMessage(newTrades, (trade) => accountLabels.get(trade.account_id));
      await sendPushToUser({ userId, kind: 'trades', ...message });
    } catch {
      // Never fail sync if push notification fails
    }
  }

  return {
    connectionsSynced: authorizations.length,
    accountsSynced,
    holdingsSynced,
    transactionsSynced,
    historySnapshotsSynced,
    warnings,
    notices,
    syncedAt: nowIso,
  };
}
