import { createSnapTradeClient } from './client';
import {
  mapAuthorizationToConnection,
  mapSnapTradeAccount,
  mapSnapTradeActivity,
  mapSnapTradePosition,
} from './mapper';

export async function createBrokeragePortalUrl({
  snaptrade = createSnapTradeClient(),
  reconnectConnectionId = null,
  customRedirect = null,
} = {}) {
  const params = {
    connectionType: 'read',
  };
  if (reconnectConnectionId) {
    params.reconnect = reconnectConnectionId;
  }
  if (customRedirect) {
    params.customRedirect = customRedirect;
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

  // 1. Sync Brokerage Authorizations
  const authResponse = await snaptrade.connections.listBrokerageAuthorizations();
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
  const accountsResponse = await snaptrade.accountInformation.listAllUserAccounts();
  const rawAccounts = Array.isArray(accountsResponse?.data?.results)
    ? accountsResponse.data.results
    : Array.isArray(accountsResponse?.data)
      ? accountsResponse.data
      : [];

  let accountsSynced = 0;
  let holdingsSynced = 0;
  let transactionsSynced = 0;

  for (const acct of rawAccounts) {
    let balances = null;
    try {
      const balRes = await snaptrade.accountInformation.getAccountBalancesV2({
        accountId: acct.id,
      });
      balances = balRes?.data || null;
    } catch (err) {
      if (err?.response?.status === 429) {
        warnings.push(`Rate limit reached fetching balances for ${acct.display_name || acct.id}.`);
      } else {
        warnings.push(`Balance fetch skipped for ${acct.display_name || acct.id}.`);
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

    const { data: dbAccount, error: acctErr } = await supabase
      .from('investment_accounts')
      .upsert(accountPayload, { onConflict: 'user_id,external_account_id' })
      .select('id')
      .single();

    if (acctErr || !dbAccount) {
      warnings.push(`Failed saving account ${accountPayload.account_name}.`);
      continue;
    }

    accountsSynced += 1;

    // 3. Sync positions for investment accounts
    if (!acct.kind || acct.kind === 'investment') {
      try {
        const posRes = await snaptrade.accountInformation.getAllAccountPositions({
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
            warnings.push(`Holdings error for ${accountPayload.account_name}: ${holdErr.message}`);
          } else {
            holdingsSynced += mappedPositions.length;
          }
        }
      } catch (err) {
        warnings.push(
          `Positions unavailable for ${accountPayload.account_name} (${err?.response?.status || 'error'}).`
        );
      }

      // 4. Sync recent transactions (last 90 days by default)
      try {
        const txRes = await snaptrade.accountInformation.getAccountTransactions({
          accountId: acct.id,
          limit: 100,
        });
        const txList = Array.isArray(txRes?.data?.data) ? txRes.data.data : [];
        if (txList.length > 0) {
          const mappedTx = txList.map((activity) =>
            mapSnapTradeActivity({
              activity,
              dbAccountId: dbAccount.id,
              userId,
            })
          );

          const { error: txErr } = await supabase
            .from('transactions')
            .upsert(mappedTx, { onConflict: 'user_id,dedup_hash', ignoreDuplicates: true });

          if (txErr) {
            warnings.push(`Transactions error for ${accountPayload.account_name}: ${txErr.message}`);
          } else {
            transactionsSynced += mappedTx.length;
          }
        }
      } catch {
        warnings.push(`Transaction history unavailable for ${accountPayload.account_name}.`);
      }
    }
  }

  return {
    connectionsSynced: authorizations.length,
    accountsSynced,
    holdingsSynced,
    transactionsSynced,
    warnings,
    syncedAt: nowIso,
  };
}
