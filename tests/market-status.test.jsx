import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarketStatus } from '@/components/common/MarketStatus';

describe('Market status', () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    ['2026-12-21T14:29:40Z', 'Market closed', 'Market open'],
    ['2026-12-21T20:59:40Z', 'Market open', 'Market closed'],
  ])('changes within half a minute (%s)', (start, before, after) => {
    vi.useFakeTimers({ now: new Date(start) });
    render(<MarketStatus />);
    expect(screen.getByText(before)).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(30000));
    expect(screen.getByText(after)).toBeInTheDocument();
  });
});
