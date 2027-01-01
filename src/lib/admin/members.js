import { googlePictureOf } from '@/lib/auth/googlePicture';
import { deletionRequestOf } from '@/lib/account/deleteAccount';
import { brokerRequestsOf } from './brokerageChoices';
import { liveAtOf, liveStatusOf } from './liveAccess';
import { lastActiveOf } from './lastSeen';
import { aiQuestionsThisMonth } from './aiUsage';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * What the admin page shows: who the members are and how they use the app. Never balances,
 * holdings or amounts.
 */
export function buildAdminOverview({
  users = [],
  profiles = [],
  connections = [],
  accounts = [],
  now = Date.now(),
}) {
  const names = new Map(profiles.map((profile) => [profile.id, profile.display_name]));
  // How many accounts each link has sent; a working link with none is still waiting for them.
  const accountsOf = new Map();
  for (const { brokerage_connection_id: id } of accounts) {
    if (id) accountsOf.set(id, (accountsOf.get(id) || 0) + 1);
  }
  const statusOf = (row) =>
    row.connection_status === 'connected' && !accountsOf.get(row.id) ? 'waiting' : row.connection_status;
  const brokeragesOf = new Map();
  for (const row of connections) {
    if (row.provider !== 'snaptrade') continue;
    brokeragesOf.set(row.user_id, [
      ...(brokeragesOf.get(row.user_id) || []),
      { id: row.id, name: row.brokerage_name, status: statusOf(row), lastSyncedAt: row.last_synced_at },
    ]);
  }
  const isRecent = (date) => Boolean(date) && now - new Date(date).getTime() < WEEK_MS;

  const members = users
    .map((user) => ({
      id: user.id,
      email: user.email || '',
      name: names.get(user.id) || user.user_metadata?.full_name || '',
      pictureUrl: googlePictureOf(user),
      createdAt: user.created_at,
      // The later of the last login and the last time the app was open.
      lastSignInAt: lastActiveOf(user),
      isConfirmed: Boolean(user.email_confirmed_at),
      signInWith: user.app_metadata?.providers || [user.app_metadata?.provider].filter(Boolean),
      brokerages: brokeragesOf.get(user.id) || [],
      aiQuestions: aiQuestionsThisMonth(user.app_metadata, now),
      deletionRequestedAt: deletionRequestOf(user),
      // Each brokerage asked for, with 'requested', 'approved' or 'declined'; `brokerAnyApproved`
      // is an approval from before, covering them all
      brokerRequests: brokerRequestsOf(user.app_metadata).requests,
      brokerAnyApproved: brokerRequestsOf(user.app_metadata).any,
      brokerAccessAt: user.app_metadata?.broker_access_at || null,
      // Live prices: 'admin', 'approved', 'requested', 'declined' or 'none'
      liveStatus: liveStatusOf(user),
      liveAt: liveAtOf(user),
    }))
    .sort((a, b) => String(b.lastSignInAt || b.createdAt).localeCompare(String(a.lastSignInAt || a.createdAt)));

  const connected = members.flatMap((member) => member.brokerages).filter((b) => b.status !== 'disconnected');
  return {
    totals: {
      members: members.length,
      newThisWeek: members.filter((member) => isRecent(member.createdAt)).length,
      signedInThisWeek: members.filter((member) => isRecent(member.lastSignInAt)).length,
      withBrokerage: members.filter((member) => member.brokerages.some((b) => b.status !== 'disconnected')).length,
      brokerageConnections: connected.length,
      aiQuestions: members.reduce((sum, member) => sum + member.aiQuestions, 0),
      // Members given live prices (not the admin), and those waiting: so the admin sees when the
      // price service is asked more
      livePrices: members.filter((member) => member.liveStatus === 'approved').length,
      liveWaiting: members.filter((member) => member.liveStatus === 'requested').length,
    },
    members,
    loadedAt: now,
  };
}

/** Reads every member, with the admin client. */
export async function loadAdminOverview(admin) {
  const users = [];
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    users.push(...data.users);
    if (data.users.length < 1000) break;
  }
  const [profiles, connections, accounts] = await Promise.all([
    admin.from('profiles').select('id, display_name'),
    admin
      .from('brokerage_connections')
      .select('id, user_id, provider, brokerage_name, connection_status, last_synced_at'),
    // Only which link each account came from: never its name, balance or holdings.
    admin.from('investment_accounts').select('brokerage_connection_id'),
  ]);
  for (const result of [profiles, connections, accounts]) if (result.error) throw result.error;
  return buildAdminOverview({
    users,
    profiles: profiles.data,
    connections: connections.data,
    accounts: accounts.data,
  });
}
