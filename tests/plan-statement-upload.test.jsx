import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CsvImportModal } from '@/components/brokerage/CsvImportModal';
import {
  planStatementHoldings,
  planAccount,
  savedPlanStatements,
  statementDate,
} from '@/lib/portfolio/planAccounts';
import { withHeldStatements } from '@/lib/portfolio/settingsData';

// Made-up statements, as /api/csv/statement gives them
const read = (plan, value, asOf = '2026-09-30', saved = {}) => ({
  saved,
  planStatement: {
    brokerage: 'Manulife',
    plan,
    from: '2026-07-01',
    asOf,
    value,
    wentIn: { member: 0, employer: 100, total: 100 },
    funds: [{ code: '1111', name: 'Made-up Fund', units: 10, price: value / 10, value }],
  },
});

const pdf = (name) => new File(['%PDF-'], name, { type: 'application/pdf' });

function mockServer(byName) {
  const posted = [];
  global.fetch = vi.fn(async (url, init) => {
    if (url === '/api/csv/statement') {
      const name = init.body.get('file').name;
      return { ok: true, json: async () => byName[name] };
    }
    const body = JSON.parse(init.body);
    posted.push(body);
    return { ok: true, json: async () => ({ accountName: body.plan, added: false }) };
  });
  return posted;
}

afterEach(() => {
  vi.restoreAllMocks();
  delete global.fetch;
});

describe('plan statements in the brokerage statement window', () => {
  it('reads several at once, shows each plan as read, and updates every account straight away', async () => {
    const posted = mockServer({
      'a.pdf': read('rpp', 5000),
      'b.pdf': read('rrsp', 3000),
      'c.pdf': read('spousal', 2000),
    });
    const onImported = vi.fn();
    render(<CsvImportModal open onClose={() => {}} onImported={onImported} />);
    fireEvent.change(screen.getByLabelText('PDF statement'), {
      target: { files: [pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf')] },
    });

    expect(await screen.findByText('3 plan statements')).toBeInTheDocument();
    expect(screen.getByLabelText('Plan of c.pdf')).toHaveValue('spousal');
    expect(screen.getByLabelText('Plan of b.pdf')).toHaveValue('rrsp');
    expect(screen.getAllByText('as of Sep 30, 2026')).toHaveLength(3);
    expect(screen.getByText(/not final for the year/)).toBeInTheDocument();

    // Each account is updated as soon as its statement is read
    await waitFor(() => expect(screen.getAllByText('Updated')).toHaveLength(3));
    expect(posted.map((b) => [b.plan, b.value, b.asOf])).toEqual([
      ['rpp', 5000, '2026-09-30'],
      ['rrsp', 3000, '2026-09-30'],
      ['spousal', 2000, '2026-09-30'],
    ]);
    expect(onImported).toHaveBeenCalledTimes(1);
  });

  it('shows a statement again, and leaves out an older one of the same plan', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:statement');
    URL.revokeObjectURL = vi.fn();
    mockServer({ 'june.pdf': read('rrsp', 2500, '2026-06-30'), 'sep.pdf': read('rrsp', 3000) });
    render(<CsvImportModal open onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('PDF statement'), {
      target: { files: [pdf('june.pdf'), pdf('sep.pdf')] },
    });
    expect(await screen.findByText(/sep\.pdf is a later statement/)).toBeInTheDocument();

    // The later one updates its account; the older one is left out
    expect(await screen.findByText('Updated')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update account' })).toBeDisabled();

    fireEvent.click(screen.getAllByRole('button', { name: 'View statement' })[1]);
    expect(screen.getByTitle('Statement sep.pdf')).toHaveAttribute('src', 'blob:statement');
  });

  it('keeps the statement date with the holdings', () => {
    expect(statementDate('2026-09-30')).toBe('Sep 30, 2026');
    const [one] = planStatementHoldings(planAccount('rpp'), {
      value: 100,
      asOf: '2026-09-30',
      funds: [{ code: '1', name: 'Fund', units: 4, price: 25 }],
    });
    expect(one).toEqual({
      ticker: 'GROUP-RPP-1',
      securityName: 'Fund (statement of Sep 30, 2026)',
      quantity: 4,
      price: 25,
    });
  });

  it('offers no update for a statement already saved, or older than the one saved', async () => {
    mockServer({
      'a.pdf': read('rrsp', 3000, '2026-09-30', { rrsp: { asOf: '2026-09-30', value: 3000 } }),
      'b.pdf': read('spousal', 1800, '2026-06-30', {
        spousal: { asOf: '2026-09-30', value: 2000 },
      }),
    });
    render(<CsvImportModal open onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('PDF statement'), {
      target: { files: [pdf('a.pdf'), pdf('b.pdf')] },
    });
    expect(await screen.findByText('Up to date')).toBeInTheDocument();
    expect(screen.getByText(/already from a later statement, of Sep 30, 2026/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update account' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Update all/ })).not.toBeInTheDocument();
    // A statement already saved can still be applied again, by hand
    fireEvent.click(screen.getByRole('button', { name: 'Update again' }));
    expect(await screen.findByText('Updated')).toBeInTheDocument();
  });

  it('knows what each account holds, and lists a held statement with no record in history', () => {
    const rows = [
      {
        brokerage: 'Example Life',
        ticker: 'GROUP-RRSP-1',
        security_name: 'Fund (statement of Sep 30, 2026)',
        quantity: 10,
        current_price: 30,
        updated_at: '2026-12-28T10:00:00Z',
      },
      {
        brokerage: 'Example Life',
        ticker: 'GROUP-SRRSP',
        security_name: 'Spousal RRSP balance',
        quantity: 1,
        current_price: 500,
      },
    ];
    expect(savedPlanStatements(rows)).toEqual({
      rrsp: { asOf: '2026-09-30', value: 300, documented: false },
      spousal: { asOf: null, value: 500, documented: false },
    });
    const history = withHeldStatements([], rows);
    expect(
      history.map((item) => [item.statement.plan, item.statement.value, item.createdAt]),
    ).toEqual([['rrsp', 300, '2026-12-28T10:00:00Z']]);
    const recorded = [
      { brokerage: 'Example Life', statement: { plan: 'rrsp', asOf: '2026-09-30' } },
    ];
    expect(withHeldStatements(recorded, rows)).toHaveLength(1);
  });
});
