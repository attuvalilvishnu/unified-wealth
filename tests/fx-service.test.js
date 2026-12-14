import { describe, expect, it, vi } from 'vitest';
import { fetchLiveUsdToCadRate, getLatestUsdToCadRate } from '@/lib/currency/fx';

describe('FX rate provider & caching', () => {
  it('fetches primary USD/CAD rate from Bank of Canada Valet API', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        observations: [{ d: '2026-12-11', FXUSDCAD: { v: '1.4315' } }],
      }),
    });

    const rate = await fetchLiveUsdToCadRate({ fetchImpl: mockFetch });
    expect(rate).not.toBeNull();
    expect(rate.rate).toBe(1.4315);
    expect(rate.source).toBe('Bank of Canada');
    expect(rate.rateDate).toBe('2026-12-11');
  });

  it('falls back to Frankfurter when Bank of Canada fails', async () => {
    const mockFetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('BoC unreachable'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ date: '2026-12-11', rates: { CAD: 1.429 } }),
      });

    const rate = await fetchLiveUsdToCadRate({ fetchImpl: mockFetch });
    expect(rate).not.toBeNull();
    expect(rate.rate).toBe(1.429);
    expect(rate.source).toBe('Frankfurter (ECB)');
  });

  it('falls back to cached Supabase fx_rates row when live providers are unavailable', async () => {
    const mockFetch = vi.fn().mockRejectedValue(new Error('Offline'));

    const limitMock = vi
      .fn()
      .mockResolvedValueOnce({ data: [] }) // today cache miss
      .mockResolvedValueOnce({
        data: [
          {
            base_currency: 'USD',
            target_currency: 'CAD',
            exchange_rate: '1.4210',
            source: 'Bank of Canada',
            rate_date: '2020-01-01',
            recorded_at: '2020-01-01T17:00:00Z',
          },
        ],
      });

    const mockSupabase = {
      from: vi.fn(() => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          limit: limitMock,
        };
        return chain;
      }),
    };

    const res = await getLatestUsdToCadRate({
      supabase: mockSupabase,
      adminClient: null,
      fetchImpl: mockFetch,
    });

    expect(res.rate).toBe(1.421);
    expect(res.source).toContain('Cached');
    expect(res.stale).toBe(true);
    expect(res.unavailable).toBe(false);
  });

  it('returns unavailable cleanly when offline and no cache exists', async () => {
    const mockFetch = vi.fn().mockRejectedValue(new Error('Offline'));
    const res = await getLatestUsdToCadRate({
      supabase: null,
      adminClient: null,
      fetchImpl: mockFetch,
    });
    expect(res.rate).toBeNull();
    expect(res.unavailable).toBe(true);
  });
});
