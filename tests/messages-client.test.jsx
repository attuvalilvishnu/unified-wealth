import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { marketDayOf } from '@/lib/portfolio/dayChange';
import { MessagesClient } from '@/components/messages/MessagesClient';

const people = [
  { id: 'a', displayName: 'Alex M.', maskedEmail: 'al***@example.com', unreadCount: 2, lastMessage: 'Hi' },
  { id: 'b', displayName: 'Priya S.', maskedEmail: 'pr***@example.com', unreadCount: 0 },
];
const message = (id, peer, body, createdAt) => ({
  id, senderId: peer, recipientId: 'me', body, createdAt,
});
const threads = {
  a: [
    message('1', 'a', 'Old hello', '2025-03-04T15:00:00Z'),
    message('2', 'a', 'New hello', new Date().toISOString()),
  ],
  b: [message('3', 'b', 'Priya here', new Date().toISOString())],
};

const address = vi.hoisted(() => ({ query: '' }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(address.query) }));

describe('Community page', () => {
  let phone;
  let urls;
  let hold;
  let portfolio;
  let removed;
  let removeFails;

  beforeEach(() => {
    phone = false;
    address.query = '';
    urls = [];
    hold = {};
    removeFails = false;
    portfolio = { shareEnabled: false };
    vi.stubGlobal('matchMedia', () => ({
      matches: phone, addEventListener() {}, removeEventListener() {},
    }));
    removed = [];
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      if (options?.method === 'DELETE') {
        removed.push(String(url));
        return { ok: !removeFails, json: async () => (removeFails ? { error: 'Nope' } : {}) };
      }
      urls.push(String(url));
      if (String(url).includes('/community/portfolio')) {
        return { ok: true, json: async () => portfolio };
      }
      const peer = new URL(url, 'http://x').searchParams.get('peerId') || '';
      if (hold[peer]) await hold[peer];
      return {
        ok: true,
        json: async () => ({
          currentUserId: 'me', activePeerId: peer || 'a', users: people, messages: threads[peer || 'a'],
        }),
      };
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  const asked = () => urls.filter((u) => u.startsWith('/api/messages'));

  it('starts with the people on a phone and marks nothing as read until a chat is opened', async () => {
    phone = true;
    render(<MessagesClient />);
    fireEvent.click(await screen.findByRole('button', { name: /Alex M\./ }));
    expect(asked()).toEqual(['/api/messages']);
    await waitFor(() => expect(asked()).toContain('/api/messages?peerId=a'));
    expect(await screen.findByText('New hello')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Community' }));
    const before = asked().length;
    await waitFor(() => expect(asked().length).toBeGreaterThan(before));
    expect(asked().at(-1)).toBe('/api/messages');
  });

  it('opens the chat of a message notification straight away, also on a phone', async () => {
    phone = true;
    address.query = 'chat=b';
    const counts = [];
    const onCount = (event) => counts.push(event.detail);
    window.addEventListener('uw:unread-messages', onCount);
    render(<MessagesClient />);
    expect(await screen.findByText('Priya here')).toBeInTheDocument();
    expect(asked()[0]).toBe('/api/messages?peerId=b');
    expect(counts[0]).toBe(2);
    window.removeEventListener('uw:unread-messages', onCount);
  });

  it('changes Last market day to Today when the market opens while the page is open', async () => {
    const figures = (dayReturnDate) => ({
      shareEnabled: true,
      portfolio: {
        totalSymbols: 1, dayReturnPct: 1, dayReturnDate, allTimeReturnPct: 3.1, dividendYieldPct: 1,
        bySector: [], byAssetClass: [],
        holdings: [{ ticker: 'XEQT', weightPct: 100, securityName: 'XEQT', assetType: 'ETF' }],
      },
    });
    portfolio = figures('2020-01-03');
    render(<MessagesClient />);
    expect(await screen.findByText('Last market day')).toBeInTheDocument();
    portfolio = figures(marketDayOf(Date.now()));
    const later = Date.now() + 6 * 60 * 1000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(await screen.findByText('Today’s return')).toBeInTheDocument();
    vi.mocked(Date.now).mockRestore();
  });

  it('shows dollar totals only when they are sent', async () => {
    const figures = (totals) => ({
      shareEnabled: true,
      portfolio: {
        totalSymbols: 1, dayReturnPct: 1, dayReturnDate: '2020-01-03', allTimeReturnPct: 3.1,
        dividendYieldPct: 1, bySector: [], byAssetClass: [], totals,
        holdings: [{ ticker: 'XEQT', weightPct: 100, securityName: 'XEQT', assetType: 'ETF' }],
      },
    });
    portfolio = figures(undefined);
    const { unmount } = render(<MessagesClient />);
    expect(await screen.findByText('Percentages only')).toBeInTheDocument();
    expect(await screen.findByText('+3.1%')).toBeInTheDocument();
    expect(screen.queryByText('Total portfolio value')).toBeNull();
    expect(document.body.textContent).not.toContain('$');
    unmount();

    portfolio = figures({ currency: 'CAD', portfolioValue: 51234.5, allTimeReturn: 1540.25 });
    render(<MessagesClient />);
    expect(await screen.findByText('Total portfolio value')).toBeInTheDocument();
    expect(screen.getByText('$51,234.50')).toBeInTheDocument();
    expect(screen.getByText('+$1,540.25')).toBeInTheDocument();
  });

  it('shows the day above messages from different days', async () => {
    render(<MessagesClient />);
    expect(await screen.findByText('Today')).toBeInTheDocument();
    expect(screen.getByText(/Mar.* 4.*2025/)).toBeInTheDocument();
  });

  it('names the last market day and the only leftover position', async () => {
    portfolio = {
      shareEnabled: true,
      portfolio: {
        totalSymbols: 5, dayReturnPct: 1.13, dayReturnDate: '2020-01-03', allTimeReturnPct: 3.1,
        dividendYieldPct: 1.66, bySector: [], byAssetClass: [],
        holdings: [['XEQT', 75.3], ['VFV', 10.1], ['QQC', 5.1], ['VDY', 4.8], ['CASH', 4.7]].map(
          ([ticker, weightPct]) => ({ ticker, weightPct, returnPct: -1.5, dayReturnPct: 0.42, securityName: ticker, assetType: 'ETF' })
        ),
      },
    };
    render(<MessagesClient />);
    // Once for the whole portfolio and once for each of the five positions
    expect(await screen.findAllByText(/^Last market day/)).toHaveLength(6);
    expect(screen.getAllByText('+0.42%')).toHaveLength(5);
    expect(screen.getByText('+1.13%')).toBeInTheDocument();
    expect(screen.getAllByText('-1.5%')).toHaveLength(5);
    expect(screen.queryByText('OTHER')).toBeNull();
    expect(screen.getAllByText('CASH').length).toBeGreaterThan(1);
  });

  it('clears a chat only after asking, up to the last message shown', async () => {
    render(<MessagesClient />);
    await screen.findByText('New hello');
    fireEvent.click(screen.getByRole('button', { name: 'Clear chat' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Alex M. will still see them');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(removed).toEqual([]);

    const last = threads.a.at(-1).createdAt;
    const before = threads.a;
    fireEvent.click(screen.getByRole('button', { name: 'Clear chat' }));
    threads.a = [];
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryByText('New hello')).toBeNull());
    threads.a = before;
    expect(removed).toEqual([`/api/messages?peerId=a&upTo=${encodeURIComponent(last)}`]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers to delete only sent messages and keeps one that could not be deleted', async () => {
    const before = threads.a;
    threads.a = [
      ...before,
      { id: 'mine', senderId: 'me', recipientId: 'a', body: 'Oops', createdAt: new Date().toISOString() },
    ];
    render(<MessagesClient />);
    await screen.findByText('Oops');
    expect(screen.getAllByRole('button', { name: /^Delete message/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Delete message: Oops' }));
    removeFails = true;
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nope');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Oops')).toBeInTheDocument();

    removeFails = false;
    fireEvent.click(screen.getByRole('button', { name: 'Delete message: Oops' }));
    threads.a = before;
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Oops')).toBeNull());
    expect(removed).toEqual(['/api/messages?id=mine', '/api/messages?id=mine']);
    expect(screen.getByText('New hello')).toBeInTheDocument();
  });

  it('keeps the chat the user switched to when an earlier reply arrives late', async () => {
    render(<MessagesClient />);
    await screen.findByText('New hello');
    let release;
    hold.a = new Promise((resolve) => {
      release = resolve;
    });
    await waitFor(() => expect(asked()).toContain('/api/messages?peerId=a'));
    fireEvent.change(screen.getByLabelText('Message input'), { target: { value: 'for Alex' } });
    fireEvent.click(screen.getByRole('button', { name: /Priya S\./ }));
    expect(screen.getByLabelText('Message input')).toHaveValue('');
    expect(await screen.findByText('Priya here')).toBeInTheDocument();
    await act(async () => release());
    expect(screen.getByText('Priya here')).toBeInTheDocument();
    expect(screen.queryByText('New hello')).toBeNull();
  });
});
