/**
 * Places one label per slice in a column on each side of the ring, level with its slice where
 * possible and never on top of another label. Slices need `share` (0 to 1), in ring order.
 */
export function placeRingLabels({ slices, cx, cy, radius, columnOffset, lineHeight, height }) {
  let start = 0;
  const points = slices.map((slice, index) => {
    const angle = (start + slice.share / 2) * 2 * Math.PI - Math.PI / 2;
    start += slice.share;
    const side = Math.cos(angle) >= 0 ? 1 : -1;
    return {
      index,
      side,
      x1: cx + Math.cos(angle) * radius,
      y1: cy + Math.sin(angle) * radius,
      x: cx + side * columnOffset,
      y: cy + Math.sin(angle) * (radius + 6),
    };
  });

  for (const side of [1, -1]) {
    const column = points.filter((p) => p.side === side).sort((a, b) => a.y - b.y);
    const margin = lineHeight / 2;
    const gap = Math.min(lineHeight, (height - margin * 2) / Math.max(1, column.length - 1));
    // Labels that would touch form a block, centred on where its labels want to be.
    const blocks = [];
    for (const point of column) {
      let block = { points: [point], top: point.y };
      for (;;) {
        const size = (block.points.length - 1) * gap;
        block.top = Math.max(margin, Math.min(block.top, height - margin - size));
        const above = blocks[blocks.length - 1];
        if (!above || above.top + above.points.length * gap <= block.top + 0.001) break;
        blocks.pop();
        const joined = [...above.points, ...block.points];
        block = {
          points: joined,
          top: joined.reduce((sum, p, i) => sum + p.y - i * gap, 0) / joined.length,
        };
      }
      blocks.push(block);
    }
    for (const block of blocks) {
      block.points.forEach((point, i) => {
        point.labelY = block.top + i * gap;
      });
    }
  }
  return points.map(({ index, side, x1, y1, x, labelY }) => ({ index, side, x1, y1, x, y: labelY }));
}
