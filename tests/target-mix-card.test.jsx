import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { savedMixTarget, TargetMixCard } from '@/components/portfolio/TargetMixCard';

const holdings = [
  { ticker: 'XEQT.TO', marketValueDisplay: 8000, assetType: 'ETF' },
  { ticker: 'VFV.TO', marketValueDisplay: 2000, assetType: 'ETF' },
];
const growth = {
  id: 'g',
  name: 'Growth',
  rows: [
    { symbol: 'XEQT.TO', weight: 50 },
    { symbol: 'VFV.TO', weight: 50 },
  ],
};
const steady = { id: 's', name: 'Steady', rows: [{ symbol: 'XEQT', weight: 100 }] };

const show = (props, user = {}) =>
  render(
    <PreferencesProvider initialUser={{ id: 'u', ...user }}>
      <TargetMixCard holdings={holdings} currency="CAD" {...props} />
    </PreferencesProvider>,
  );
const buys = () =>
  within(screen.getByRole('table'))
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.textContent);

describe('Where to put new money', () => {
  it('reads a saved mix as a target, by the holdings’ symbols', () => {
    expect(savedMixTarget(growth)).toEqual([
      { symbol: 'XEQT', pct: 50 },
      { symbol: 'VFV', pct: 50 },
    ]);
  });

  it('aims for the mix My plan uses, and for another mix or your own target when picked', () => {
    show(
      { savedMixes: [growth, steady], planMixId: 'g' },
      { targetMix: [{ symbol: 'XEQT', pct: 100 }] },
    );
    expect(screen.getByRole('button', { name: 'Aim for' })).toHaveTextContent(
      'Growth (in My plan)',
    );
    // $1,000 more goes to VFV, the one under its 50%
    expect(buys()).toEqual(['XEQT80.0%50.0%—', 'VFV20.0%50.0%$1,000']);
    // No editing a saved mix here
    expect(screen.queryByRole('button', { name: /target/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Aim for' }));
    fireEvent.click(screen.getByRole('option', { name: 'Your target mix' }));
    expect(buys()).toEqual(['XEQT80.0%100.0%$1,000']);
    expect(screen.getByRole('button', { name: 'Edit target' })).toBeInTheDocument();
  });

  it('is your own target without saved mixes', () => {
    show({}, { targetMix: [{ symbol: 'VFV', pct: 40 }] });
    expect(screen.queryByRole('button', { name: 'Aim for' })).not.toBeInTheDocument();
    expect(buys()[0]).toMatch(/^VFV/);
  });
});
