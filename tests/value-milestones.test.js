import { describe, expect, it } from 'vitest';
import {
  milestoneMessage,
  milestoneName,
  milestonesCrossed,
  milestonesNewlyPassed,
} from '@/lib/portfolio/valueMilestones';

describe('value milestones', () => {
  it('names them short', () => {
    expect([100_000, 250_000, 1_000_000, 10_000_000].map(milestoneName)).toEqual([
      '$100K',
      '$250K',
      '$1M',
      '$10M',
    ]);
    expect(milestoneMessage(250_000).title).toBe('Your portfolio reached $250K');
  });

  it('finds the first day each was reached, leaving out one passed before the records', () => {
    const points = [
      { date: '2025-03-01', value: 260_000 },
      { date: '2025-02-05', value: 120_000 },
      { date: '2025-06-10', value: 510_000 },
      { date: '2025-05-01', value: 480_000 },
      { date: '2025-07-01', value: 490_000 },
    ];
    // $100K was passed before the first record: no day to give it
    expect(milestonesCrossed(points)).toEqual([
      { value: 250_000, date: '2025-03-01' },
      { value: 500_000, date: '2025-06-10' },
    ]);
    expect(milestonesCrossed(points.slice(0, 1))).toEqual([]);
  });

  it('tells a milestone passed just now from one passed before', () => {
    expect(milestonesNewlyPassed(95_000, 101_000)).toEqual([100_000]);
    expect(milestonesNewlyPassed(105_000, 110_000)).toEqual([]);
    expect(milestonesNewlyPassed(240_000, 510_000)).toEqual([250_000, 500_000]);
    // Back up after a dip: not again
    expect(milestonesNewlyPassed(120_000, 101_000)).toEqual([]);
  });
});
