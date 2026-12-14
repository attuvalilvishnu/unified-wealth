'use client';

export function Sparkline({ points = [], positive = true, width = 84, height = 28 }) {
  if (!Array.isArray(points) || points.length < 2) {
    return null;
  }

  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const pad = 3;

  const coords = points.map((val, idx) => {
    const x = (idx / (points.length - 1)) * width;
    const y = pad + (1 - (val - min) / span) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const strokeColor = positive ? 'var(--accent-emerald-bright)' : 'var(--accent-red)';

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <polyline
        fill="none"
        stroke={strokeColor}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords.join(' ')}
      />
    </svg>
  );
}
