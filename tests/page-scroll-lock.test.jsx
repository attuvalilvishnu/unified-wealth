import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { usePageScrollLock } from '@/lib/hooks/usePageScrollLock';

describe('usePageScrollLock', () => {
  it('holds the page still while open, and until the last of two open pop-ups closes', () => {
    const page = document.documentElement.style;
    const first = renderHook(({ on }) => usePageScrollLock(on), { initialProps: { on: true } });
    expect(page.overflow).toBe('hidden');
    // One opened over it (Compare over the quick view)
    const second = renderHook(() => usePageScrollLock(true));
    first.rerender({ on: false });
    expect(page.overflow).toBe('hidden');
    second.unmount();
    expect(page.overflow).toBe('');
    first.unmount();
    expect(page.overflow).toBe('');
  });
});
