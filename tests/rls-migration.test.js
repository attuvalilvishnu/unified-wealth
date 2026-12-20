import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const USER_OWNED_TABLES = [
  'profiles',
  'brokerage_connections',
  'investment_accounts',
  'holdings',
  'transactions',
  'manual_holdings',
  'portfolio_snapshots',
  'csv_imports',
];

describe('Supabase RLS migration verification', () => {
  const migrationPath = path.resolve(
    process.cwd(),
    'supabase/migrations/0001_initial_schema.sql'
  );
  const sql = fs.readFileSync(migrationPath, 'utf8');

  it('includes the favorite accounts profile migration', () => {
    const favoriteMigration = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/0011_favorite_accounts.sql'),
      'utf8'
    );
    expect(favoriteMigration).toMatch(
      /add column if not exists favorite_accounts jsonb not null default '\[\]'::jsonb/i
    );
  });

  it('enables Row Level Security on every table including fx_rates', () => {
    for (const table of [...USER_OWNED_TABLES, 'fx_rates']) {
      expect(sql).toMatch(
        new RegExp(`alter table public\\.${table} enable row level security;`, 'i')
      );
    }
  });

  it('enforces auth.uid() ownership policies on all user-owned tables', () => {
    expect(sql).toMatch(/on public\.profiles[\s\S]*auth\.uid\(\) = id/i);

    for (const table of USER_OWNED_TABLES.filter((t) => t !== 'profiles')) {
      expect(sql).toMatch(
        new RegExp(`on public\\.${table}[\\s\\S]*auth\\.uid\\(\\) = user_id`, 'i')
      );
    }
  });

  it('restricts fx_rates to authenticated read-only access (no client write policies)', () => {
    expect(sql).toMatch(
      /create policy "fx_rates_read_authenticated" on public\.fx_rates\s+for select to authenticated using \(true\);/i
    );
    expect(sql).not.toMatch(/create policy [^;]*on public\.fx_rates\b[^;]*for (insert|update|delete|all)/i);
  });
});
