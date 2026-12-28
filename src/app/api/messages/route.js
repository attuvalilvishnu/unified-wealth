import { NextResponse } from 'next/server';
import { clearedChatsOf, isClearedMessage } from '@/lib/community/clearedChats';
import { sendPushToUser } from '@/lib/push/sendPush';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { saveMovedSettings } from '@/lib/supabase/userSettings';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function maskEmail(email) {
  if (!email || !email.includes('@')) return '';
  const [local, domain] = email.split('@');
  if (local.length <= 2) return `${local[0] || '*'}*@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
}

export async function GET(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({
      isSample: true,
      currentUserId: 'sample-user',
      users: [
        {
          id: 'sample-peer-1',
          displayName: 'Alex M.',
          maskedEmail: 'al***@example.com',
          sharePortfolioPct: true,
          unreadCount: 1,
          lastMessage: 'How is your XEQT vs VOO split looking for 2027?',
          lastMessageAt: new Date(Date.now() - 3600 * 1000).toISOString(),
        },
        {
          id: 'sample-peer-2',
          displayName: 'Priya S.',
          maskedEmail: 'pr***@example.com',
          sharePortfolioPct: true,
          unreadCount: 0,
          lastMessage: null,
          lastMessageAt: null,
        },
      ],
      messages: [
        {
          id: 'm1',
          senderId: 'sample-peer-1',
          recipientId: 'sample-user',
          body: 'Hey! Just checked out UnifiedWealth. How is your XEQT vs VOO split looking for 2027?',
          createdAt: new Date(Date.now() - 3600 * 1000).toISOString(),
        },
      ],
    });
  }

  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: 'Server admin client is not configured.' },
      { status: 503 }
    );
  }

  const url = new URL(request.url);
  const peerId = url.searchParams.get('peerId')?.trim() || '';

  const [{ data: profiles }, { data: rawMessages }] = await Promise.all([
    admin
      .from('profiles')
      .select('id, display_name, email, share_portfolio_pct')
      .neq('id', ctx.user.id)
      .order('display_name', { ascending: true }),
    ctx.supabase
      .from('direct_messages')
      .select('id, sender_id, recipient_id, body, read_at, created_at')
      .or(`sender_id.eq.${ctx.user.id},recipient_id.eq.${ctx.user.id}`)
      .order('created_at', { ascending: false })
      .limit(500),
  ]);

  // The newest 500, oldest first, without what the user cleared
  const allMsgs = (rawMessages || []).filter((m) => !isClearedMessage(m, ctx.user)).reverse();

  // Mark unread messages from active peer as read
  if (peerId) {
    const unreadIds = allMsgs
      .filter((m) => m.sender_id === peerId && m.recipient_id === ctx.user.id && !m.read_at)
      .map((m) => m.id);
    if (unreadIds.length > 0) {
      await ctx.supabase
        .from('direct_messages')
        .update({ read_at: new Date().toISOString() })
        .in('id', unreadIds);
    }
  }

  // Build peer summaries (exclude logged-in user)
  const users = (profiles || [])
    .filter((p) => p.id !== ctx.user.id)
    .map((p) => {
    const peerMsgs = allMsgs.filter(
      (m) =>
        (m.sender_id === p.id && m.recipient_id === ctx.user.id) ||
        (m.sender_id === ctx.user.id && m.recipient_id === p.id)
    );
    const unreadCount =
      p.id === peerId
        ? 0
        : peerMsgs.filter((m) => m.sender_id === p.id && !m.read_at).length;
    const latest = peerMsgs.length > 0 ? peerMsgs[peerMsgs.length - 1] : null;
    return {
      id: p.id,
      displayName: p.display_name || p.email?.split('@')[0] || 'Investor',
      maskedEmail: maskEmail(p.email),
      sharePortfolioPct: p.share_portfolio_pct !== false,
      unreadCount,
      lastMessage: latest?.body || null,
      lastMessageAt: latest?.created_at || null,
    };
  });

  users.sort((a, b) => {
    const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
    const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
    if (tb !== ta) return tb - ta;
    return a.displayName.localeCompare(b.displayName);
  });

  const activePeerId = peerId || users[0]?.id || '';
  const thread = activePeerId
    ? allMsgs
        .filter(
          (m) =>
            (m.sender_id === activePeerId && m.recipient_id === ctx.user.id) ||
            (m.sender_id === ctx.user.id && m.recipient_id === activePeerId)
        )
        .map((m) => ({
          id: m.id,
          senderId: m.sender_id,
          recipientId: m.recipient_id,
          body: m.body,
          readAt: m.read_at,
          createdAt: m.created_at,
        }))
    : [];

  return NextResponse.json({
    isSample: false,
    currentUserId: ctx.user.id,
    activePeerId,
    users,
    messages: thread,
  });
}

export async function POST(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Database not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const recipientId = String(payload?.recipientId || '').trim();
  const body = String(payload?.body || '').trim();

  if (!recipientId || recipientId === ctx.user.id) {
    return NextResponse.json({ error: 'Valid recipient is required.' }, { status: 400 });
  }
  if (!body || body.length > 2000) {
    return NextResponse.json(
      { error: 'Message must be between 1 and 2000 characters.' },
      { status: 400 }
    );
  }

  const { data, error } = await ctx.supabase
    .from('direct_messages')
    .insert({
      sender_id: ctx.user.id,
      recipient_id: recipientId,
      body,
    })
    .select('id, sender_id, recipient_id, body, read_at, created_at')
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const senderName =
    ctx.profile?.display_name || ctx.user.email?.split('@')[0] || 'UnifiedWealth Investor';
  try {
    await sendPushToUser({
      userId: recipientId,
      kind: 'messages',
      title: `New message from ${senderName}`,
      body: body.length > 120 ? `${body.slice(0, 117)}…` : body,
      url: `/community?chat=${ctx.user.id}`,
    });
  } catch {
    // Non-fatal if push delivery fails
  }

  return NextResponse.json({
    message: {
      id: data.id,
      senderId: data.sender_id,
      recipientId: data.recipient_id,
      body: data.body,
      readAt: data.read_at,
      createdAt: data.created_at,
    },
  });
}

/** `?id=` deletes a sent message for both people; `?peerId=&upTo=` clears a chat for the user only. */
export async function DELETE(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Database not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const params = new URL(request.url).searchParams;
  const id = params.get('id') || '';
  const peerId = params.get('peerId') || '';
  const upTo = new Date(params.get('upTo') || '');

  if (UUID.test(id)) {
    const { data, error } = await ctx.supabase
      .from('direct_messages')
      .delete()
      .eq('id', id)
      .eq('sender_id', ctx.user.id)
      .select('id');
    if (error) {
      console.error('[api/messages] DELETE error:', error);
      return NextResponse.json({ error: 'Could not delete the message.' }, { status: 500 });
    }
    if (!data?.length) {
      return NextResponse.json({ error: 'That message was not found.' }, { status: 404 });
    }
    return NextResponse.json({ deletedId: id });
  }

  if (!UUID.test(peerId) || Number.isNaN(upTo.getTime())) {
    return NextResponse.json({ error: 'Choose a message or a chat.' }, { status: 400 });
  }

  const cleared = clearedChatsOf(ctx.user);
  const before = Date.parse(cleared[peerId]) || 0;
  const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, {
      cleared_chats: {
        ...cleared,
        [peerId]: new Date(Math.max(before, upTo.getTime())).toISOString(),
      },
    });
  if (error) {
    return NextResponse.json({ error: 'Could not clear the chat.' }, { status: 500 });
  }
  return NextResponse.json({ clearedPeerId: peerId });
}
