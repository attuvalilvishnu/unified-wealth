import { describe, expect, it } from 'vitest';
import { mergedOrder, myListRows, normalizeMyList } from '@/lib/portfolio/watchlist';

describe('My list', () => {
  it('keeps clean symbols once, in order', () => {
    expect(normalizeMyList({ order: ['aapl', 'AAPL', 'bad symbol!', 'MSFT'] })).toEqual({ order: ['AAPL', 'MSFT'] });
    expect(normalizeMyList(null)).toEqual({ order: [] });
  });

  it('shows only the watched ones on it, in its order', () => {
    const rows = [{ symbol: 'C' }, { symbol: 'B' }, { symbol: 'A' }];
    expect(myListRows(rows, { order: ['A', 'GONE', 'C'] }).map((r) => r.symbol)).toEqual(['A', 'C']);
  });

  it('keeps hidden ones in place when the shown ones are dragged', () => {
    expect(mergedOrder(['A', 'H', 'B', 'C'], ['A', 'B', 'C'], ['C', 'A', 'B'])).toEqual(['C', 'H', 'A', 'B']);
  });
});
