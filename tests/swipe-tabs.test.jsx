import { fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { expect, it } from 'vitest';
import { BrokerageTabs } from '@/components/common/BrokerageTabs';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { useSwipeTabs } from '@/lib/hooks/useSwipeTabs';

function Page({ brokerages }) {
  const [brokerage, setBrokerage] = useState('ALL');
  const [tab, setTab] = useState('a');
  const ref = useRef(null);
  useSwipeTabs(ref);
  return (
    <main>
      <BrokerageTabs brokerages={brokerages} value={brokerage} onChange={setBrokerage} />
      <div ref={ref} role="tablist" aria-label="Page">
        {['a', 'b', 'c'].map((key) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
            {key.toUpperCase()}
          </button>
        ))}
      </div>
      <p>Some text</p>
      <table><tbody><tr><td>Wide table</td></tr></tbody></table>
    </main>
  );
}

const show = (brokerages) =>
  render(
    <PreferencesProvider>
      <Page brokerages={brokerages} />
    </PreferencesProvider>
  );
const swipe = (el, dx, dy = 0) => {
  fireEvent.touchStart(el, { touches: [{ clientX: 200, clientY: 300 }] });
  fireEvent.touchEnd(el, { changedTouches: [{ clientX: 200 + dx, clientY: 300 + dy }] });
};
const selected = (label) =>
  screen.getByRole('tablist', { name: label }).querySelector('[aria-selected="true"]').textContent;

it('moves between the page tabs with a swipe', () => {
  show(['Wealthsimple']);
  // One brokerage: no brokerage tabs, so the page tabs move.
  expect(screen.queryByRole('tablist', { name: 'Brokerage' })).toBeNull();
  const text = screen.getByText('Some text');
  swipe(text, -120);
  expect(selected('Page')).toBe('B');
  swipe(text, -120);
  swipe(text, -120);
  // No tab after the last.
  expect(selected('Page')).toBe('C');
  swipe(text, 120);
  expect(selected('Page')).toBe('B');
  // Too short, or more up and down than across: a scroll, not a swipe.
  swipe(text, -40);
  swipe(text, -90, 80);
  expect(selected('Page')).toBe('B');
  // A table keeps its own swipes.
  swipe(screen.getByText('Wide table'), -120);
  expect(selected('Page')).toBe('B');
});

it('moves between brokerages first when there are some', () => {
  show(['Wealthsimple', 'Questrade']);
  const text = screen.getByText('Some text');
  swipe(text, -120);
  expect(selected('Brokerage')).toBe('Wealthsimple');
  expect(selected('Page')).toBe('A');
  swipe(text, -120);
  expect(selected('Brokerage')).toBe('Questrade');
  swipe(text, 120);
  swipe(text, 120);
  expect(selected('Brokerage')).toBe('All');
  expect(selected('Page')).toBe('A');
});
