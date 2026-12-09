type Point = { x: number; y: number };

// Presentation only: connect the existing plotted samples with bounded cubic curves.
// Every sample is retained. Monotone control points cannot invent peaks or valleys.
export function smoothDensityPath(samples: readonly Point[]): string {
  const rounded = (value: number) => Number(value.toFixed(6));
  const points = samples.map(({ x, y }) => ({ x: rounded(x), y: rounded(y) }));
  if (!points.length) return '';
  const fmt = (value: number) => value.toFixed(6);
  const slopes = points.slice(1).map((point, i) => {
    const dx = point.x - points[i].x;
    return dx > 0 ? (point.y - points[i].y) / dx : 0;
  });
  const tangent = (i: number) => {
    if (i === 0) return slopes[0] ?? 0;
    if (i === points.length - 1) return slopes[i - 1];
    const before = slopes[i - 1], after = slopes[i];
    return before * after > 0 ? Math.sign(before) * Math.min(Math.abs(before), Math.abs(after)) : 0;
  };
  const parts = [`M${fmt(points[0].x)} ${fmt(points[0].y)}`];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], dx = b.x - a.x;
    // Distinct measurements may project to the same subpixel x. Retain their y
    // coordinates rather than widening a genuinely narrow peak.
    if (!(dx > 0)) {
      if (a.y !== b.y || a.x !== b.x) parts.push(`L${fmt(b.x)} ${fmt(b.y)}`);
      continue;
    }
    const clamp = (value: number) => Math.max(Math.min(a.y, b.y), Math.min(Math.max(a.y, b.y), value));
    parts.push(`C${fmt(a.x + dx / 3)} ${fmt(clamp(a.y + tangent(i - 1) * dx / 3))} ${fmt(b.x - dx / 3)} ${fmt(clamp(b.y - tangent(i) * dx / 3))} ${fmt(b.x)} ${fmt(b.y)}`);
  }
  return parts.join(' ');
}
