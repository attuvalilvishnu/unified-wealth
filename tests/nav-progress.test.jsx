import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

let pathname = '/dashboard';
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
}));

import { NavProgress } from '@/components/layout/NavProgress';

describe('Bar at the top while a page opens', () => {
  it('starts when a link is clicked and finishes once the new page shows', () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <>
        <NavProgress />
        <a href="/portfolio" onClick={(e) => e.preventDefault()}>
          Portfolio
        </a>
        <a href="https://example.com/">Elsewhere</a>
      </>,
    );
    expect(screen.queryByRole('progressbar')).toBeNull();

    // A link out of the app does not start it.
    fireEvent.click(screen.getByText('Elsewhere'), { button: 0 });
    expect(screen.queryByRole('progressbar')).toBeNull();

    fireEvent.click(screen.getByText('Portfolio'), { button: 0 });
    expect(screen.getByRole('progressbar', { name: 'Opening page' })).toBeInTheDocument();

    pathname = '/portfolio';
    rerender(
      <>
        <NavProgress />
        <a href="/portfolio">Portfolio</a>
      </>,
    );
    act(() => vi.advanceTimersByTime(400));
    expect(screen.queryByRole('progressbar')).toBeNull();
    vi.useRealTimers();
  });
});
