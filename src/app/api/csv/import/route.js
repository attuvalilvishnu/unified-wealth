import { NextResponse } from 'next/server';
import { createTransactionMatcher, loadImportContext } from '@/lib/csv/existing';
import { parseAndValidateCsv } from '@/lib/csv/parser';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { recordPortfolioSnapshot } from '@/lib/portfolio/snapshots';
import { checkRateLimit } from '@/lib/validation/rateLimit';

export async function POST(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rl = checkRateLimit(`csv-import:${ctx.user.id}`, { limit: 20, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many CSV import requests. Please wait a moment.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const csvText = typeof body.csvText === 'string' ? body.csvText : '';
  const filename =
    typeof body.filename === 'string' && body.filename.trim()
      ? body.filename.trim().slice(0, 140)
      : 'upload.csv';
  const brokerageOverride = typeof body.brokerage === 'string' ? body.brokerage : 'Auto';
  const importTypeOverride = typeof body.importType === 'string' ? body.importType : 'Auto';
  const defaultAccountName =
    typeof body.accountName === 'string' && body.accountName.trim()
      ? body.accountName.trim()
      : 'CSV Imported Account';

  const accountId = typeof body.accountId === 'string' && body.accountId ? body.accountId : null;

  let context;
  try {
    context = await loadImportContext(ctx.supabase, ctx.user.id, accountId);
  } catch {
    // Without them, what is already there would be imported a second time.
    return NextResponse.json({ error: 'Could not load your transactions.' }, { status: 500 });
  }
  if (accountId && !context.account) {
    return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
  }
  const { accounts: existingAccounts, holdings: existingHoldings, existingTxHashes } = context;

  const accountById = new Map(existingAccounts.map((a) => [a.id, a]));
  const accountByName = new Map(
    existingAccounts.map((a) => [`${a.brokerage_name}:${a.account_name}`, a])
  );

  const existingHoldingKeys = new Set(
    existingHoldings.map((h) => {
      const acct = accountById.get(h.account_id);
      return `${acct?.account_name || defaultAccountName}:${h.ticker}:${h.currency}`;
    })
  );

  let parsed;
  try {
    parsed = parseAndValidateCsv({
      csvText,
      brokerageOverride,
      importTypeOverride,
      defaultAccountName,
      existingTxHashes,
      existingHoldingKeys,
      account: context.account,
      isAlreadyInAccount: createTransactionMatcher(context.accountTransactions),
    });
  } catch (err) {
    return NextResponse.json({ error: err.message || 'CSV validation failed.' }, { status: 400 });
  }

  // Prevent double-counting SnapTrade-synced holdings via CSV holdings import
  if (parsed.importType === 'holdings') {
    const conflict = parsed.validRows.find((r) => {
      const match = existingAccounts.find(
        (a) =>
          a.sync_source === 'snaptrade' &&
          a.account_name.toLowerCase() === r.accountName.toLowerCase()
      );
      return Boolean(match);
    });
    if (conflict) {
      return NextResponse.json(
        {
          error: `Account "${conflict.accountName}" is already synced via SnapTrade. Choose "A new account" with another name to avoid counting them twice.`,
        },
        { status: 409 }
      );
    }
  }

  let importedRows = 0;
  const nowIso = new Date().toISOString();

  // Resolve or create CSV accounts cleanly
  const ensureAccount = async (brokerageName, accountName, currency) => {
    if (context.account) return context.account.id;
    const key = `${brokerageName}:${accountName}`;
    if (accountByName.has(key)) {
      return accountByName.get(key).id;
    }

    const { data: created, error } = await ctx.supabase
      .from('investment_accounts')
      .insert({
        user_id: ctx.user.id,
        brokerage_name: brokerageName,
        account_name: accountName,
        account_type: 'CSV Import',
        currency,
        sync_source: 'csv',
        last_synced_at: nowIso,
      })
      .select('id, account_name, brokerage_name, currency, sync_source')
      .single();

    if (error || !created) {
      throw new Error(`Unable to create account ${accountName}: ${error?.message || 'error'}`);
    }
    accountByName.set(key, created);
    return created.id;
  };

  try {
    if (parsed.importType === 'holdings' && parsed.validRows.length > 0) {
      const holdingPayloads = [];
      for (const row of parsed.validRows) {
        const accountId = await ensureAccount(row.brokerageName, row.accountName, row.currency);
        holdingPayloads.push({
          user_id: ctx.user.id,
          account_id: accountId,
          ticker: row.ticker,
          security_name: row.securityName,
          asset_type: row.assetType,
          quantity: row.quantity,
          average_cost: row.averageCost,
          cost_basis_reliable: row.costBasisReliable,
          current_price: row.currentPrice,
          currency: row.currency,
          market_value: row.marketValue,
          source: 'csv',
          price_as_of: nowIso,
        });
      }

      const { error: holdErr } = await ctx.supabase
        .from('holdings')
        .upsert(holdingPayloads, { onConflict: 'account_id,ticker,currency,source' });

      if (holdErr) throw new Error(holdErr.message);
      importedRows = holdingPayloads.length;
    } else if (parsed.importType === 'transactions' && parsed.validRows.length > 0) {
      const txPayloads = [];
      for (const row of parsed.validRows) {
        const accountId = await ensureAccount(row.brokerageName, row.accountName, row.currency);
        txPayloads.push({
          user_id: ctx.user.id,
          account_id: accountId,
          ticker: row.ticker,
          transaction_type: row.transactionType,
          quantity: row.quantity,
          price: row.price,
          fees: row.fees,
          total_amount: row.totalAmount,
          currency: row.currency,
          description: row.description,
          source: 'csv',
          dedup_hash: row.dedupHash,
          transaction_date: row.transactionDate,
        });
      }

      const { error: txErr } = await ctx.supabase
        .from('transactions')
        .upsert(txPayloads, { onConflict: 'user_id,dedup_hash', ignoreDuplicates: true });

      if (txErr) throw new Error(txErr.message);
      importedRows = txPayloads.length;
    }
  } catch (err) {
    await ctx.supabase.from('csv_imports').insert({
      user_id: ctx.user.id,
      filename,
      brokerage: parsed.brokerage,
      import_type: parsed.importType,
      import_status: 'failed',
      imported_rows: 0,
      duplicate_rows: parsed.duplicateRows.length,
      rejected_rows: parsed.invalidRows.length,
      error_summary: [{ error: err.message }],
    });
    return NextResponse.json({ error: err.message || 'CSV import failed.' }, { status: 500 });
  }

  const importStatus =
    parsed.invalidRows.length > 0 && importedRows > 0
      ? 'partial'
      : importedRows === 0 && parsed.invalidRows.length > 0
        ? 'failed'
        : 'completed';

  await ctx.supabase.from('csv_imports').insert({
    user_id: ctx.user.id,
    filename,
    brokerage: parsed.brokerage,
    import_type: parsed.importType,
    import_status: importStatus,
    imported_rows: importedRows,
    duplicate_rows: parsed.duplicateRows.length,
    rejected_rows: parsed.invalidRows.length,
    error_summary: parsed.invalidRows.slice(0, 25),
  });

  let snapshot = null;
  if (importedRows > 0) {
    snapshot = await recordPortfolioSnapshot({
      supabase: ctx.supabase,
      userId: ctx.user.id,
      snapshotSource: 'csv_import',
    });
  }

  return NextResponse.json({
    ok: true,
    importStatus,
    importedRows,
    duplicateRows: parsed.duplicateRows.length,
    rejectedRows: parsed.invalidRows.length,
    snapshot,
  });
}
