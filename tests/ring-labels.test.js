import { describe, expect, it } from 'vitest';
import { placeRingLabels } from '@/components/charts/ringLabels';

const place = (values) => {
  const total = values.reduce((a, b) => a + b, 0);
  return placeRingLabels({
    slices: values.map((value) => ({ share: value / total })),
    cx: 190, cy: 125, radius: 76, columnOffset: 90, lineHeight: 15, height: 250,
  });
};

describe('placeRingLabels', () => {
  it.each([
    ['even slices', [1, 1, 1, 1]],
    ['one slice', [1]],
    ['many tiny slices together', [50, 20, 10, ...Array(12).fill(0.5)]],
    ['tiny slices and a big one last', [...Array(8).fill(0.2), 90]],
  ])('keeps every label apart, in order and inside: %s', (_, values) => {
    const labels = place(values);
    expect(labels).toHaveLength(values.length);
    for (const side of [1, -1]) {
      const column = labels.filter((l) => l.side === side).sort((a, b) => a.y - b.y);
      column.forEach((label, i) => {
        expect(label.y).toBeGreaterThanOrEqual(7.49);
        expect(label.y).toBeLessThanOrEqual(242.51);
        if (i > 0) expect(label.y - column[i - 1].y).toBeGreaterThanOrEqual(14.99);
      });
      // Same order as the slices, so the lines never cross.
      const order = column.map((l) => l.index);
      expect(order).toEqual([...order].sort((a, b) => (side > 0 ? a - b : b - a)));
    }
  });

  it('puts a label level with its slice when there is room', () => {
    const [right, left] = place([1, 1]);
    expect(right).toMatchObject({ side: 1, x: 280 });
    expect(right.y).toBeCloseTo(125);
    expect(left).toMatchObject({ side: -1, x: 100 });
  });
});
