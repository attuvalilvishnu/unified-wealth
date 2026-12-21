import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ValueChart, valueTicks } from '@/components/trading/ValueChart';
import { loadAccountHistory, toPoints } from '@/lib/trading/accountHistory';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const at = (hoursAgo) => new Date(NOW - hoursAgo * 3_600_000).toISOString();

describe('saved account history', () => {
  it('keeps recent hours, one value per older day, and skips missing values', () => {
    const snapshots = [
      { captured_at: at(1), net_liquidation: 3 },
      { captured_at: at(2), net_liquidation: null },
      { captured_at: at(3), net_liquidation: '2.5' },
      { captured_at: '2026-11-01T18:00:00Z', net_liquidation: 2 },
      { captured_at: '2026-11-01T17:00:00Z', net_liquidation: 1 },
    ];
    expect(toPoints(snapshots, NOW).map((p) => p.value)).toEqual([2, 2.5, 3]);
  });

  it('reads past the 1000-row limit and reports database errors', async () => {
    const ranges = [];
    const db = (fail) => ({
      schema: () => ({
        from: (table) => {
          let window = null;
          const query = new Proxy({}, {
            get: (_, name) => {
              if (name === 'then') {
                return (done) => {
                  if (fail) return done({ data: null, error: { code: '42501' } });
                  if (table === 'broker_accounts') return done({ data: [{ id: 'a', masked_account_id: 'DU•••1' }], error: null });
                  if (table !== 'account_snapshots' || !window) return done({ data: [], error: null });
                  const size = window[0] === 0 ? 1000 : 5;
                  return done({ data: Array.from({ length: size }, () => ({ captured_at: at(1), net_liquidation: 1 })), error: null });
                };
              }
              return (...args) => {
                if (name === 'range') { window = args; ranges.push(args); }
                return query;
              };
            },
          });
          return query;
        },
      }),
    });
    const [account] = await loadAccountHistory(db(false), 'u', { now: NOW });
    expect(account.points).toHaveLength(1005);
    expect(account.latest).toBeNull();
    expect(ranges).toEqual([[0, 999], [1000, 1999]]);
    await expect(loadAccountHistory(db(true), 'u')).rejects.toThrow(/42501/);
  });

  it('draws the value, switches range and reads values by keyboard', () => {
    const points = [{ at: at(24 * 20), value: 1000 }, { at: at(5), value: 1100 }, { at: at(1), value: 1210 }];
    render(<ValueChart points={points} currency="CAD" />);
    expect(screen.getByText(/\+21\.00% since/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '1 week' }));
    expect(screen.getByText(/\+10\.00% since/)).toBeInTheDocument();
    const chart = screen.getByRole('group', { name: /Paper account value/ });
    fireEvent.keyDown(chart, { key: 'Home' });
    expect(within(chart).getByText('$1,100.00')).toBeInTheDocument();
  });

  it('handles no values, one value and flat values, and can hide amounts', () => {
    const { rerender, container } = render(<ValueChart points={[]} currency="CAD" />);
    expect(screen.getByText(/No account value/)).toBeInTheDocument();
    rerender(<ValueChart points={[{ at: at(1), value: 1000 }]} currency="CAD" />);
    expect(screen.getByText(/One value saved so far/)).toBeInTheDocument();
    rerender(<ValueChart points={[{ at: at(2), value: 1000000 }, { at: at(1), value: 1000000 }]} currency="CAD" hidden />);
    fireEvent.keyDown(screen.getByRole('group', { name: /Paper account value/ }), { key: 'End' });
    expect(container.innerHTML).not.toMatch(/NaN|Infinity|1,000,000/);
    expect(valueTicks(0, 0)).toEqual([0, 0.25]);
  });
});
