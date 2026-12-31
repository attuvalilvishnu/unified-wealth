import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LiveQuote, liveEstimate, useLiveQuotes } from '@/components/trading/StrategyV2View';

afterEach(() => vi.restoreAllMocks());

function Row({ symbols }) {
  const live = useLiveQuotes(symbols);
  return (
    <div>
      {[...new Set(symbols)].map((s) => (
        <div key={s} data-testid={s}>
          <LiveQuote quote={live[s]} />
        </div>
      ))}
    </div>
  );
}

it('shows each open trade’s live quote and keeps it updating', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let msft = 465.15;
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (url) =>
      String(url).includes('/MSFT/')
        ? new Response(JSON.stringify({ price: msft, time: '2026-12-30T14:59:32.000Z' }))
        : new Response('{}', { status: 404 }),
    );
  render(<Row symbols={['MSFT', 'AAPL', 'MSFT']} />);
  await waitFor(() => expect(screen.getByTestId('MSFT').textContent).toMatch(/live \$465\.15/));
  // One read per distinct stock, from the stock page's live route
  expect(fetchMock.mock.calls.map(([u]) => String(u)).sort()).toEqual([
    '/api/instruments/AAPL/tick',
    '/api/instruments/MSFT/tick',
  ]);
  expect(screen.getByTestId('MSFT').firstChild.getAttribute('title')).toMatch(/reference only/);
  // No quote: nothing shown
  expect(screen.getByTestId('AAPL').textContent).toBe('');
  // 5 seconds later it reads again and shows the new price
  msft = 466.02;
  await vi.advanceTimersByTimeAsync(5000);
  await waitFor(() => expect(screen.getByTestId('MSFT').textContent).toMatch(/live \$466\.02/));
  vi.useRealTimers();
});

it('reads nothing when no trade is open', () => {
  const fetchMock = vi.spyOn(globalThis, 'fetch');
  render(<Row symbols={[]} />);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('estimates an open trade at the live quote, costs so far included', () => {
  // Bought 1.446 at $460.72; the last completed bar is still the buy price; the 0.05% buy cost
  const t = { qty: 1.446, buyPrice: 460.72, price: 460.72, pnl: -0.333 };
  const e = liveEstimate(t, { price: 465.0 });
  expect(e.pnl).toBeCloseTo(1.446 * (465 - 460.72) - 0.333, 6);
  expect(e.returnPct).toBeCloseTo((e.pnl / (1.446 * 460.72)) * 100, 6);
  // Once the bar has moved, only the rest of the way to the live price is added
  const later = { ...t, price: 463, pnl: 1.446 * (463 - 460.72) - 0.333 };
  expect(liveEstimate(later, { price: 465 }).pnl).toBeCloseTo(e.pnl, 6);
  expect(liveEstimate(t, null)).toBeNull();
  expect(liveEstimate(t, { price: 0 })).toBeNull();
});

it('estimates a V1 open trade at the live quote from its last close', async () => {
  const { v1LiveChangePct } = await import('@/components/trading/SwingView');
  // Up 1% to the last close of $101; live $102.01 is another 1% on top
  const t = { price: 101, returnPct: 1 };
  expect(v1LiveChangePct(t, { price: 102.01 })).toBeCloseTo(2.01, 6);
  expect(v1LiveChangePct(t, null)).toBeNull();
});

it('V1 Change leads with the live change when there is a quote, close under it', async () => {
  const { ChangeCell } = await import('@/components/trading/SwingView');
  const row = (props) =>
    render(
      <table>
        <tbody>
          <tr>
            <ChangeCell {...props} />
          </tr>
        </tbody>
      </table>,
    );
  const { container, unmount } = row({ change: 0, live: -1.3, part: 666.67 });
  const cell = container.querySelector('td');
  expect(cell.textContent).toMatch(/^live\s*[−-]1\.3%/);
  expect(cell.textContent).toMatch(/close \+0\.0%/);
  unmount();
  const plain = row({ change: 2.5, live: null, part: 1000 }).container.querySelector('td');
  expect(plain.textContent).toMatch(/^\+2\.5%/);
  expect(plain.textContent).not.toMatch(/live/);
});
