import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { deletionBellItems } from '@/lib/account/deletionNotices';
import { brokerBellItems } from '@/lib/admin/brokerNotices';
import { liveBellItems } from '@/lib/admin/liveNotices';
import { brokerRequestsOf } from '@/lib/admin/brokerageChoices';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { readUserSetting, saveUserSetting } from '@/lib/supabase/userSettings';
import { SAMPLE_CONNECTIONS, SAMPLE_TRANSACTIONS } from '@/lib/sample/portfolioSample';
import {
  mergeReadStates,
  normalizeReadState,
  TRIM_AT,
  trimReadIds,
} from '@/lib/notifications/readState';
import { mapAccountRow } from '@/lib/portfolio/snapshots';
import { readHiddenBrokerages } from '@/lib/portfolio/hiddenBrokerages';
import { isClearedMessage } from '@/lib/community/clearedChats';
import { normalizePlan, PLAN_ALERT_ID, usesPlanRate } from '@/lib/portfolio/wealthsimplePlan';
import {
  milestoneMessage,
  milestonesCrossed,
  VALUE_MILESTONES,
} from '@/lib/portfolio/valueMilestones';
import { formatCurrency, formatSymbol } from '@/utils/format';

function buildTransactionNotification(tx) {
  const type = (tx.transaction_type || tx.transactionType || '').toUpperCase();
  const ticker = tx.ticker ? formatSymbol(tx.ticker) : '';
  const amount = Number(tx.total_amount ?? tx.net_amount ?? tx.netAmount ?? 0);
  const currency = (tx.currency || 'CAD').toUpperCase();
  const formattedAmt = Number.isFinite(amount) && amount !== 0
    ? formatCurrency(Math.abs(amount), currency)
    : null;
  const date = tx.created_at || tx.transaction_date || tx.transactionDate || null;

  if (type === 'DIVIDEND') {
    return {
      id: `tx-${tx.id}`,
      category: 'dividend',
      title: ticker ? `${ticker} dividend received` : 'Dividend received',
      detail: [formattedAmt, tx.accountName].filter(Boolean).join(' · '),
      timestamp: date,
      href: '/dividends',
      priority: 'normal',
    };
  }

  if (type === 'CONTRIBUTION' || type === 'DEPOSIT') {
    return {
      id: `tx-${tx.id}`,
      category: 'contribution',
      title: type === 'CONTRIBUTION' ? 'Account contribution' : 'Cash deposit',
      detail: [formattedAmt, tx.accountName].filter(Boolean).join(' · '),
      timestamp: date,
      href: '/transactions',
      priority: 'normal',
    };
  }

  if (type === 'BUY' || type === 'SELL') {
    // A trade is re-recorded under a new row id when it settles, so identify it by its details.
    // That way one that was already cleared stays cleared.
    const tradeId = tx.account_id
      ? [
          'trade',
          tx.account_id,
          type,
          tx.ticker || '',
          String(tx.transaction_date || '').slice(0, 10),
          Math.abs(Number(tx.quantity || 0)).toFixed(4),
        ].join('-')
      : `tx-${tx.id}`;
    const verb = type === 'BUY' ? 'Bought' : 'Sold';
    return {
      id: tradeId,
      category: 'trade',
      title: ticker ? `${verb} ${ticker}` : `${verb} position`,
      detail: [formattedAmt, tx.accountName].filter(Boolean).join(' · '),
      timestamp: date,
      href: tx.ticker ? `/positions/${encodeURIComponent(tx.ticker)}` : '/transactions',
      priority: 'normal',
    };
  }

  return {
    id: `tx-${tx.id}`,
    category: 'activity',
    title: tx.description || type || 'Account activity',
    detail: [formattedAmt, tx.accountName].filter(Boolean).join(' · '),
    timestamp: date,
    href: '/transactions',
    priority: 'normal',
  };
}

function mapNotificationAccount(row) {
  const account = mapAccountRow(row);
  return [account.id, `${account.accountName} · ${account.brokerageName}`];
}

export async function GET() {
  try {
    const ctx = await getAuthenticatedContext();

    if (!ctx?.configured || !ctx?.supabase || !ctx?.user) {
      const items = [
        ...SAMPLE_CONNECTIONS.filter((c) => c.connectionStatus !== 'connected').map((c) => ({
          id: `conn-${c.id}`,
          category: 'alert',
          title: `${c.brokerageName} needs attention`,
          detail: 'Reconnect required',
          timestamp: c.lastSyncedAt,
          href: '/accounts',
          priority: 'high',
        })),
        ...SAMPLE_TRANSACTIONS.slice(0, 6).map(buildTransactionNotification),
      ];
      return NextResponse.json({ items });
    }

    const { supabase, user } = ctx;

    const [{ data: connections }, { data: transactions }, { data: csvImports }, { data: incomingMsgs }, { data: accountRows }, { data: valueRows }] =
      await Promise.all([
        supabase
          .from('brokerage_connections')
          .select('id, brokerage_name, connection_status, last_synced_at, last_error_message')
          .eq('user_id', user.id)
          .order('last_synced_at', { ascending: false })
          .limit(10),
        supabase
          .from('transactions')
          .select('id, account_id, transaction_type, ticker, quantity, total_amount, currency, transaction_date, description, created_at')
          .eq('user_id', user.id)
          .order('transaction_date', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(20),
        supabase
          .from('csv_imports')
          .select('id, filename, brokerage, imported_rows, created_at')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(3),
        supabase
          .from('direct_messages')
          .select('id, sender_id, body, read_at, created_at')
          .eq('recipient_id', user.id)
          .order('created_at', { ascending: false })
          .limit(8),
        supabase
          .from('investment_accounts')
          .select('id, brokerage_name, account_name, account_type, nickname, currency, cash_balance')
          .eq('user_id', user.id),
        // For the milestones passed: the first value recorded, then the first day at or over
        // each milestone (one row each, however long the history)
        // Not worth failing the bell for: without them, no milestones show
        (async () => {
          try {
            const answers = await Promise.all(
              [0, ...VALUE_MILESTONES].map((value) =>
                supabase
                  .from('portfolio_snapshots')
                  .select('snapshot_date, total_value_cad')
                  .eq('user_id', user.id)
                  .neq('snapshot_source', 'tx_backfill')
                  .gte('total_value_cad', value)
                  .order('snapshot_date', { ascending: true })
                  .limit(1)
              )
            );
            return { data: answers.flatMap((a) => a?.data || []) };
          } catch {
            return { data: [] };
          }
        })(),
      ]);

    const items = [];

    const shownMsgs = (incomingMsgs || []).filter((m) => !isClearedMessage(m, user));
    if (shownMsgs.length > 0) {
      const senderIds = Array.from(new Set(shownMsgs.map((m) => m.sender_id).filter(Boolean)));
      const senderNames = new Map();
      const admin = createAdminClient();
      if (admin && senderIds.length > 0) {
        const { data: senders } = await admin
          .from('profiles')
          .select('id, display_name, email')
          .in('id', senderIds);
        for (const s of senders || []) {
          senderNames.set(s.id, s.display_name || s.email?.split('@')[0] || 'Investor');
        }
      }
      for (const m of shownMsgs) {
        const senderName = senderNames.get(m.sender_id) || 'Investor';
        items.push({
          id: `msg-${m.id}`,
          category: 'message',
          title: `Message from ${senderName}`,
          detail: m.body,
          timestamp: m.created_at,
          href: `/community?chat=${m.sender_id}`,
          priority: !m.read_at ? 'high' : 'normal',
        });
      }
    }

    // The admin approved a brokerage, and none is linked yet
    const approvedAt = user.app_metadata?.broker_access_at;
    const brokerAnswer = brokerRequestsOf(user.app_metadata);
    const anyApproved = brokerAnswer.any || Object.values(brokerAnswer.requests).includes('approved');
    if (anyApproved && approvedAt && !(connections || []).length) {
      items.push({
        id: `broker-ok-${String(approvedAt).slice(0, 19)}`,
        category: 'sync',
        title: 'You can connect a brokerage now',
        detail: 'The admin approved your request. Connect from your profile menu or the Accounts page.',
        timestamp: approvedAt,
        href: '/accounts',
        priority: 'high',
      });
    }

    // A brokerage hidden in Settings: none of its alerts or trades
    const hidden = new Set(readHiddenBrokerages(user));
    const hiddenAccounts = new Set(
      (accountRows || []).filter((row) => hidden.has(row.brokerage_name)).map((row) => row.id)
    );
    for (const c of connections || []) {
      if (hidden.has(c.brokerage_name)) continue;
      const isAlert = c.connection_status === 'needs_reauth' || c.connection_status === 'error';
      if (!isAlert) continue;
      items.push({
        id: `conn-${c.id}`,
        category: 'alert',
        title: `${c.brokerage_name || 'Brokerage'} requires attention`,
        detail: c.last_error_message || 'Reconnect brokerage to resume sync',
        timestamp: c.last_synced_at || null,
        href: '/accounts',
        priority: 'high',
      });
    }

    const planMatters = (accountRows || []).some(
      (row) =>
        Number(row.cash_balance || 0) > 0 &&
        usesPlanRate({
          brokerageName: row.brokerage_name,
          accountType: row.account_type,
          accountName: row.account_name,
          nickname: row.nickname,
          currency: row.currency,
        })
    );
    if (planMatters && !normalizePlan(user.user_metadata?.wealthsimple_plan)) {
      items.push({
        id: PLAN_ALERT_ID,
        category: 'alert',
        title: 'Set your Wealthsimple plan',
        detail: 'Choose Core or Premium to see the interest your cash should earn',
        timestamp: null,
        href: '/settings#wealthsimple-plan',
        priority: 'high',
      });
    }

    // Each total value milestone passed, on the day it was first reached
    for (const { value, date } of milestonesCrossed(
      (valueRows || []).map((r) => ({ date: r.snapshot_date, value: r.total_value_cad }))
    )) {
      const { title, body } = milestoneMessage(value);
      items.push({
        id: `milestone-${value}`,
        category: 'milestone',
        title,
        detail: body,
        timestamp: `${date}T12:00:00Z`,
        href: '/dashboard',
        priority: 'normal',
      });
    }

    items.push(...(await deletionBellItems({ admin: createAdminClient(), user })));
    items.push(...(await brokerBellItems({ admin: createAdminClient(), user })));
    items.push(...(await liveBellItems({ admin: createAdminClient(), user })));

    for (const imp of csvImports || []) {
      items.push({
        id: `csv-${imp.id}`,
        category: 'import',
        title: `Imported ${imp.filename || 'CSV'}`,
        detail: [
          imp.brokerage,
          imp.imported_rows ? `${imp.imported_rows} rows imported` : 'CSV import complete',
        ]
          .filter(Boolean)
          .join(' · '),
        timestamp: imp.created_at,
        href: '/accounts',
        priority: 'normal',
      });
    }

    const accountNames = new Map(
      (accountRows || []).map(mapNotificationAccount)
    );
    const activityById = new Map();
    for (const tx of transactions || []) {
      if (hiddenAccounts.has(tx.account_id)) continue;
      const item = buildTransactionNotification({
        ...tx,
        accountName: accountNames.get(tx.account_id),
      });
      // Rows are newest first: the last one seen keeps the time the trade first appeared.
      activityById.set(item.id, item);
    }
    items.push(...Array.from(activityById.values()).slice(0, 10));

    // Sort high-priority alerts first, then newest timestamp
    items.sort((a, b) => {
      if (a.priority === 'high' && b.priority !== 'high') return -1;
      if (b.priority === 'high' && a.priority !== 'high') return 1;
      const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
      const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
      return tb - ta;
    });

    let read = normalizeReadState(await readUserSetting(ctx, 'notifications_read'));
    // A long list is trimmed to the notifications still in the feed, so it never fills up and
    // pushes out ids still needed (they would show as unread again on other devices). Read again
    // just before saving, so a clear saved meanwhile from another device is kept.
    if (read.ids.length > TRIM_AT) {
      try {
        const latest = await readUserSetting(ctx, 'notifications_read');
        const trimmed = trimReadIds(read, latest, items);
        const { error } = await saveUserSetting(ctx, 'notifications_read', trimmed);
        if (!error) read = trimmed;
      } catch (err) {
        console.warn('[api/notifications] Read list not trimmed:', err?.message);
      }
    }

    return NextResponse.json({ items: items.slice(0, 14), read });
  } catch (err) {
    console.error('[api/notifications] GET error:', err);
    return NextResponse.json({ items: [] }, { status: 200 });
  }
}

/** Saves what was read with the login, so it stays read on every device. */
export async function PATCH(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  const read = mergeReadStates(await readUserSetting(ctx, 'notifications_read'), body);
  const { error } = await saveUserSetting(ctx, 'notifications_read', read);
  if (error) {
    return NextResponse.json({ error: 'Failed to save read notifications' }, { status: 500 });
  }
  return NextResponse.json({ read });
}
