import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLiveTick } from '@/lib/hooks/useLiveTick';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('useLiveTick', () => {
  it('counts every 10 seconds while the market is open', () => {
    // Monday Jan 4, 2027, 11:00 AM in Toronto
    vi.setSystemTime(new Date('2027-01-04T16:00:00Z'));
    const { result } = renderHook(() => useLiveTick());
    act(() => vi.advanceTimersByTime(30_000));
    expect(result.current).toBe(3);
  });

  it('counts once a minute after prices failed to load', () => {
    vi.setSystemTime(new Date('2027-01-04T16:00:00Z'));
    const { result } = renderHook(() => useLiveTick({ slow: true }));
    act(() => vi.advanceTimersByTime(30_000));
    expect(result.current).toBe(0);
    act(() => vi.advanceTimersByTime(30_000));
    expect(result.current).toBe(1);
  });

  it('counts with the market closed only when crypto is held', () => {
    // Saturday
    vi.setSystemTime(new Date('2027-01-02T16:00:00Z'));
    const stocks = renderHook(() => useLiveTick());
    const crypto = renderHook(() => useLiveTick({ crypto: true }));
    act(() => vi.advanceTimersByTime(20_000));
    expect(stocks.result.current).toBe(0);
    expect(crypto.result.current).toBe(2);
  });
});
