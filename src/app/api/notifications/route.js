import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { SAMPLE_CONNECTIONS, SAMPLE_TRANSACTIONS } from '@/lib/sample/portfolioSample';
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
      detail: [formattedAmt, tx.account_name || tx.accountName].filter(Boolean).join(' · '),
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
      detail: [formattedAmt, tx.account_name || tx.accountName].filter(Boolean).join(' · '),
      timestamp: date,
      href: '/transactions',
      priority: 'normal',
    };
  }

  if (type === 'BUY' || type === 'SELL') {
    const verb = type === 'BUY' ? 'Bought' : 'Sold';
    return {
      id: `tx-${tx.id}`,
      category: 'trade',
      title: ticker ? `${verb} ${ticker}` : `${verb} position`,
      detail: [formattedAmt, tx.account_name || tx.accountName].filter(Boolean).join(' · '),
      timestamp: date,
      href: tx.ticker ? `/holdings/${encodeURIComponent(tx.ticker)}` : '/transactions',
      priority: 'normal',
    };
  }

  return {
    id: `tx-${tx.id}`,
    category: 'activity',
    title: tx.description || type || 'Account activity',
    detail: [formattedAmt, tx.account_name || tx.accountName].filter(Boolean).join(' · '),
    timestamp: date,
    href: '/transactions',
    priority: 'normal',
  };
}

export async function GET() {
  try {
    const ctx = await getAuthenticatedContext();

    if (!ctx?.configured || !ctx?.supabase || !ctx?.user) {
      const items = [
        ...SAMPLE_CONNECTIONS.map((c) => ({
          id: `conn-${c.id}`,
          category: c.connectionStatus === 'connected' ? 'sync' : 'alert',
          title:
            c.connectionStatus === 'connected'
              ? `${c.brokerageName} synced`
              : `${c.brokerageName} needs attention`,
          detail: c.connectionStatus === 'connected' ? 'Connected via SnapTrade' : 'Reconnect required',
          timestamp: c.lastSyncedAt,
          href: '/accounts',
          priority: c.connectionStatus === 'connected' ? 'normal' : 'high',
        })),
        ...SAMPLE_TRANSACTIONS.slice(0, 6).map(buildTransactionNotification),
      ];
      return NextResponse.json({ items });
    }

    const { supabase, user } = ctx;

    const [{ data: connections }, { data: transactions }, { data: csvImports }, { data: incomingMsgs }] =
      await Promise.all([
        supabase
          .from('brokerage_connections')
          .select('id, brokerage_name, connection_status, last_synced_at, last_error_message')
          .eq('user_id', user.id)
          .order('last_synced_at', { ascending: false })
          .limit(10),
        supabase
          .from('transactions')
          .select('id, transaction_type, ticker, total_amount, currency, transaction_date, description, created_at')
          .eq('user_id', user.id)
          .order('transaction_date', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(10),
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
      ]);

    const items = [];

    if (Array.isArray(incomingMsgs) && incomingMsgs.length > 0) {
      const senderIds = Array.from(new Set(incomingMsgs.map((m) => m.sender_id).filter(Boolean)));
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
      for (const m of incomingMsgs) {
        const senderName = senderNames.get(m.sender_id) || 'Investor';
        items.push({
          id: `msg-${m.id}`,
          category: 'message',
          title: `Message from ${senderName}`,
          detail: m.body,
          timestamp: m.created_at,
          href: '/messages',
          priority: !m.read_at ? 'high' : 'normal',
        });
      }
    }

    for (const c of connections || []) {
      const isAlert = c.connection_status === 'needs_reauth' || c.connection_status === 'error';
      const syncStamp = c.last_synced_at ? `-${c.last_synced_at}` : '';
      items.push({
        id: `conn-${c.id}${syncStamp}`,
        category: isAlert ? 'alert' : 'sync',
        title: isAlert
          ? `${c.brokerage_name || 'Brokerage'} requires attention`
          : `${c.brokerage_name || 'Brokerage'} synced`,
        detail: isAlert
          ? c.last_error_message || 'Reconnect brokerage to resume sync'
          : 'SnapTrade connection active',
        timestamp: c.last_synced_at || null,
        href: '/accounts',
        priority: isAlert ? 'high' : 'normal',
      });
    }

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

    for (const tx of transactions || []) {
      items.push(buildTransactionNotification(tx));
    }

    // Sort high-priority alerts first, then newest timestamp
    items.sort((a, b) => {
      if (a.priority === 'high' && b.priority !== 'high') return -1;
      if (b.priority === 'high' && a.priority !== 'high') return 1;
      const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
      const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
      return tb - ta;
    });

    return NextResponse.json({ items: items.slice(0, 14) });
  } catch (err) {
    console.error('[api/notifications] GET error:', err);
    return NextResponse.json({ items: [] }, { status: 200 });
  }
}
