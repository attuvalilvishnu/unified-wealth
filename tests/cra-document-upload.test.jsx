import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContributionUploadModal } from '@/components/accounts/ContributionUploadModal';
import { POST } from '@/app/api/contributions/route';
import { getAuthenticatedContext } from '@/lib/supabase/server';

vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: vi.fn() }));

describe('Uploading a CRA document', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    globalThis.fetch = realFetch;
    window.localStorage.clear();
  });

  it('shows the difference and saves the CRA amounts without asking for an action', async () => {
    const posts = [];
    globalThis.fetch = vi.fn(async (url, options) => {
      if (url === '/api/contributions') posts.push(JSON.parse(options.body));
      return Response.json({ entries: [], insertedCount: 1 });
    });
    const modal = (savedEntries = []) => (
      <ContributionUploadModal
        open
        onClose={() => {}}
        savedEntries={savedEntries}
        autoContributions={{
          byType: [{ accountType: 'RRSP', byYear: [{ year: '2024', contributions: 20000 }] }],
        }}
      />
    );
    const { rerender } = render(modal());
    fireEvent.click(screen.getByRole('tab', { name: /Paste text/ }));
    fireEvent.change(screen.getByRole('textbox'), {
      target: {
        value:
          'Notice of assessment\nTax year: 2024\nAllowable RRSP contributions deducted for 2024 12,000',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Parse CRA text' }));

    expect(await screen.findByText(/The app will use the CRA amount/)).toHaveTextContent(
      /\$20,000\.00.*\$12,000\.00/
    );
    expect(screen.queryByLabelText('Reconciliation action for RRSP 2024')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Update to CRA amounts (1)' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].entries[0]).toMatchObject({
      accountType: 'RRSP',
      taxYear: 2024,
      amount: 12000,
      mode: 'override',
      source: 'cra_text',
    });

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Updated to your CRA amounts2024 RRSP: $12,000.00 (was $20,000.00)'
    );

    // The same document again has nothing left to update.
    rerender(modal(posts[0].entries));
    fireEvent.click(screen.getByRole('button', { name: 'Parse CRA text' }));
    expect(screen.getByRole('button', { name: 'Already up to date' })).toBeDisabled();
    expect(screen.getAllByText('Updated').length).toBeGreaterThan(0);
    expect(screen.queryByText(/The app will use the CRA amount/)).toBeNull();
  });

  it('keeps a saved CRA total when another kind of entry is saved', async () => {
    const calls = [];
    const query = (op) => {
      const call = { op, filters: [] };
      calls.push(call);
      const chain = {
        then: (resolve) => resolve({ data: [], error: null }),
      };
      for (const name of ['eq', 'in', 'or', 'order', 'limit']) {
        chain[name] = (...args) => {
          call.filters.push([name, ...args]);
          return chain;
        };
      }
      return chain;
    };
    getAuthenticatedContext.mockResolvedValue({
      user: { id: 'u' },
      supabase: {
        from: () => ({
          select: () => query('select'),
          delete: () => query('delete'),
          insert: () => query('insert'),
        }),
      },
    });
    const save = async (entry) => {
      calls.length = 0;
      const res = await POST(
        new Request('http://localhost/api/contributions', {
          method: 'POST',
          body: JSON.stringify({
            entries: [{ accountType: 'RRSP', taxYear: 2025, amount: 100, ...entry }],
          }),
        })
      );
      expect(res.status).toBe(200);
      return calls.filter((c) => c.op === 'delete').map((c) => c.filters);
    };

    const [manual] = await save({ mode: 'override', source: 'manual' });
    expect(manual).toContainEqual(['in', 'source', ['manual', 'csv', 'screenshot']]);

    // An RRSP receipt replaces only itself (and what it proves), so a year's other receipts stay
    expect(await save({ mode: 'additive', source: 'cra_pdf' })).toEqual([]);
    const [tfsa] = await save({ accountType: 'TFSA', mode: 'additive', source: 'cra_pdf' });
    expect(tfsa).toContainEqual(['or', 'mode.eq.additive,source.eq.csv']);

    const cra = await save({ mode: 'override', source: 'cra_pdf' });
    expect(cra).toHaveLength(2);
    expect(cra.flat().some(([name]) => name === 'or')).toBe(false);
    expect(cra.flat()).not.toContainEqual(['in', 'source', ['manual', 'csv', 'screenshot']]);
  });
});
