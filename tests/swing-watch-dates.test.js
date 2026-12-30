import { expect, it } from 'vitest';
import { nextV1Close } from '@/components/trading/SwingView';

it('names the next close both exchanges trade, with its time', () => {
  expect(nextV1Close('2026-12-29')).toEqual({ day: '2026-12-30', time: '4:00 pm' });
  // Friday to Monday
  expect(nextV1Close('2027-01-08')).toEqual({ day: '2027-01-11', time: '4:00 pm' });
  // New Year's Day is closed, then a weekend
  expect(nextV1Close('2026-12-31')).toEqual({ day: '2027-01-04', time: '4:00 pm' });
  // Christmas Eve ends at 1:00 pm
  expect(nextV1Close('2026-12-23')).toEqual({ day: '2026-12-24', time: '1:00 pm' });
  expect(nextV1Close(null)).toBeNull();
});
