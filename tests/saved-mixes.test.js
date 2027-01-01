import { describe, expect, it } from 'vitest';
import { cleanSavedMix, historySpan, readSavedMixList, withSavedMix } from '@/lib/portfolio/savedMixes';
import { cleanCalculatorPlan, planInCurrency } from '@/lib/portfolio/calculatorPlan';

const mix = (id, name, extra = {}) => ({
  id,
  name,
  rows: [{ symbol: 'XEQT.TO', weight: 100 }],
  returnPct: 8,
  months: 60,
  ...extra,
});

describe('saved mixes', () => {
  it('keeps only a mix that reads: a name, an id, weights adding up to 100, a return', () => {
    expect(cleanSavedMix(mix('a', ''))).toBeNull();
    expect(cleanSavedMix(mix('bad id!', 'X'))).toBeNull();
    expect(cleanSavedMix(mix('a', 'X', { returnPct: 'lots' }))).toBeNull();
    expect(cleanSavedMix(mix('a', 'X', { rows: [{ symbol: 'A', weight: 50 }] }))).toBeNull();
    expect(cleanSavedMix(mix('a', '  Mine  ', { from: '2020-13', account: 'RESP' }))).toMatchObject({
      name: 'Mine',
      from: null,
      account: 'RESP',
      yieldPct: 0,
    });
  });

  it('replaces a mix of the same name in its place, and keeps no more than 20', () => {
    const list = [mix('a', 'Steady'), mix('b', 'Growth')];
    const next = withSavedMix(list, { mix: mix('c', 'steady', { returnPct: 9 }) });
    expect(next.map((m) => [m.id, m.returnPct])).toEqual([
      ['c', 9],
      ['b', 8],
    ]);
    expect(withSavedMix(list, { removeId: 'a' }).map((m) => m.id)).toEqual(['b']);
    expect(withSavedMix(list, { mix: { name: 'x' } })).toBeNull();
    const many = Array.from({ length: 25 }, (_, i) => mix(`m${i}`, `Mix ${i}`));
    expect(readSavedMixList(many)).toHaveLength(20);
    expect(readSavedMixList([mix('a', 'One'), mix('a', 'Two')])).toHaveLength(1);
  });

  it('says how long a history is', () => {
    expect(historySpan(73)).toBe('6 years 1 month');
    expect(historySpan(24)).toBe('2 years');
  });

  it('keeps in a saved plan which mix a return came from', () => {
    expect(cleanCalculatorPlan({ returnPct: 9, returnMix: 'mix-1', respReturnMix: '<x>' })).toEqual({
      returnPct: 9,
      returnMix: 'mix-1',
    });
  });
});

describe('One plan for both currencies', () => {
  it('shows the CAD plan in USD and saves a USD change back in CAD', () => {
    const cad = { yearly: 33000, goal: 1000000, fhsaYearly: 8000, years: 10, returnPct: 7, addEvery: 'year' };
    const usd = planInCurrency(cad, 1.4);
    // Amounts convert, to whole dollars; years, returns and choices stay as they are
    expect(usd).toEqual({ yearly: 23571, goal: 714286, fhsaYearly: 5714, years: 10, returnPct: 7, addEvery: 'year' });
    expect(planInCurrency({ yearly: 10000, goal: '' }, 1.4, { toCad: true })).toEqual({ yearly: 14000, goal: '' });
    // In CAD nothing changes
    expect(planInCurrency(cad, 1)).toBe(cad);
    expect(planInCurrency(null, 1.4)).toBeNull();
  });
});
