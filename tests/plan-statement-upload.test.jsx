import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CsvImportModal } from '@/components/brokerage/CsvImportModal';
import { planStatementHoldings, planAccount, statementDate } from '@/lib/portfolio/planAccounts';

// Made-up statements, as /api/csv/statement gives them
const read = (plan, value, asOf = '2026-09-30') => ({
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
  it('reads several at once, shows each plan as read, and updates every account', async () => {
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

    fireEvent.click(screen.getByRole('button', { name: 'Update all 3 accounts' }));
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

    const [june, sep] = screen.getAllByRole('button', { name: 'Update account' });
    expect(june).toBeDisabled();
    expect(sep).toBeEnabled();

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
});
