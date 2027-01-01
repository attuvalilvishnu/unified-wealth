import fs from 'node:fs';
import path from 'node:path';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND'); }, useRouter: () => ({ refresh: () => {} }), useSearchParams: () => new URLSearchParams() }));

import { AdminLoader } from '@/components/admin/AdminLoader';
import { AdminView } from '@/components/admin/AdminView';
import { aiQuestionsThisMonth, countAiQuestion, withOneMoreQuestion } from '@/lib/admin/aiUsage';
import { buildAdminOverview } from '@/lib/admin/members';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';

const NOW = new Date('2026-12-21T12:00:00Z').getTime();
const day = (n) => new Date(NOW - n * 86400000).toISOString();
const users = [
  { id: 'a', email: 'a@example.com', created_at: day(100), last_sign_in_at: day(1), email_confirmed_at: day(100),
    app_metadata: { providers: ['email', 'google'], ai_usage: { month: '2026-12', count: 4 } },
    user_metadata: { avatar_url: 'https://lh3.googleusercontent.com/a/sam' } },
  { id: 'b', email: 'b@example.com', created_at: day(2), last_sign_in_at: null, email_confirmed_at: null,
    app_metadata: { provider: 'email', ai_usage: { month: '2026-11', count: 9 } }, user_metadata: { full_name: 'Bea' } },
];
const accounts = [{ brokerage_connection_id: 'c1' }];
const connections = [
  { id: 'c1', user_id: 'a', provider: 'snaptrade', brokerage_name: 'Questrade', connection_status: 'connected' },
  { id: 'c2', user_id: 'a', provider: 'snaptrade', brokerage_name: 'Interactive Brokers', connection_status: 'connected' },
  { user_id: 'a', provider: 'snaptrade', brokerage_name: 'Wealthsimple', connection_status: 'disconnected' },
  { user_id: 'b', provider: 'csv', brokerage_name: 'File', connection_status: 'manual' },
];

beforeEach(() => vi.clearAllMocks());

it('counts members, sign-ins, brokerages and AI questions of this month', () => {
  const { totals, members } = buildAdminOverview({ users, profiles: [{ id: 'a', display_name: 'Sam' }], connections, accounts, now: NOW });
  expect(totals).toEqual({ members: 2, newThisWeek: 1, signedInThisWeek: 1, withBrokerage: 1, brokerageConnections: 2, aiQuestions: 4, livePrices: 0, liveWaiting: 0 });
  expect(members.map((m) => [m.name, m.signInWith, m.brokerages.length, m.aiQuestions, m.isConfirmed])).toEqual([
    ['Sam', ['email', 'google'], 3, 4, true],
    ['Bea', ['email'], 0, 0, false],
  ]);
});

it('starts the AI count again each month, and keeps what else the account has', async () => {
  expect(aiQuestionsThisMonth({ ai_usage: { month: '2026-12', count: 4 } }, NOW)).toBe(4);
  expect(withOneMoreQuestion({ ai_usage: { month: '2026-11', count: 9 } }, NOW)).toEqual({ month: '2026-12', count: 1 });
  const updateUserById = vi.fn().mockRejectedValue(new Error('down'));
  await countAiQuestion({ auth: { admin: { updateUserById } } }, { id: 'a', app_metadata: { provider: 'google' } });
  expect(updateUserById.mock.calls[0][1].app_metadata).toMatchObject({ provider: 'google', ai_usage: { count: 1 } });
});

it('answers "not found" to everyone but the admin, before reading anything', async () => {
  process.env.ADMIN_EMAIL = 'admin@example.com';
  for (const user of [null, { id: 'x', email: 'other@example.com' }]) {
    getAuthenticatedContext.mockResolvedValue({ configured: true, user });
    await expect(AdminLoader()).rejects.toThrow('NOT_FOUND');
  }
  expect(createAdminClient).not.toHaveBeenCalled();
  delete process.env.ADMIN_EMAIL;
});

it('lists the members with how they sign in, their brokerages and AI use', () => {
  render(<AdminView overview={buildAdminOverview({ users, connections, accounts, now: NOW })} />);
  const sam = screen.getByText('a@example.com').closest('li');
  expect(within(sam).getByRole('img', { name: 'Google' })).toBeInTheDocument();
  expect(within(sam).getByText('Questrade · Working')).toBeInTheDocument();
  // Linked, but no accounts have arrived yet.
  expect(within(sam).getByText('Interactive Brokers · Waiting for accounts')).toBeInTheDocument();
  expect(within(sam).getByText('4 AI questions')).toBeInTheDocument();
  expect(sam.querySelector('img')).toHaveAttribute('src', 'https://lh3.googleusercontent.com/a/sam');
  // No picture: the initials.
  expect(within(screen.getByText('Bea').closest('li')).getByText('B')).toBeInTheDocument();
  expect(within(screen.getByText('Bea').closest('li')).getByText('Email not confirmed')).toBeInTheDocument();
});

it('never reads balances, holdings or transactions', () => {
  const code = ['src/lib/admin/members.js', 'src/components/admin/AdminLoader.jsx']
    .map((file) => fs.readFileSync(path.resolve(process.cwd(), file), 'utf8')).join('\n');
  expect(code).not.toMatch(/from\('(holdings|manual_holdings|transactions|portfolio_snapshots|contribution_entries)'\)|loadPortalPortfolioData|cash_balance|market_value/);
  expect(code).toMatch(/from\('brokerage_connections'\)/);
  // From the accounts, only which link each one came from.
  expect(code.match(/from\('investment_accounts'\)\.select\('[^']*'\)/g)).toEqual([
    "from('investment_accounts').select('brokerage_connection_id')",
  ]);
});

it('finds members by name or email and filters them', () => {
  render(<AdminView overview={buildAdminOverview({ users, connections, accounts, now: NOW })} />);
  expect(screen.getByText('2 members')).toBeInTheDocument();

  fireEvent.change(screen.getByRole('searchbox', { name: 'Search members' }), { target: { value: 'bea' } });
  expect(screen.getByText('1 of 2')).toBeInTheDocument();
  expect(screen.queryByText('a@example.com')).not.toBeInTheDocument();

  fireEvent.change(screen.getByRole('searchbox', { name: 'Search members' }), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Brokerage' }));
  expect(screen.getByText('a@example.com')).toBeInTheDocument();
  expect(screen.queryByText('Bea')).not.toBeInTheDocument();
});
