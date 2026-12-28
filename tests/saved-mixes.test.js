import { describe, expect, it } from 'vitest';
import { cleanSavedMix, historySpan, readSavedMixList, withSavedMix } from '@/lib/portfolio/savedMixes';
import { cleanCalculatorPlan } from '@/lib/portfolio/calculatorPlan';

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
