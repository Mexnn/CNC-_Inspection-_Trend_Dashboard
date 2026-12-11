function canonical(value: string): string | null {
  if (!/^-?\d+(?:\.\d+)?$/.test(value)) return null;
  const negative = value.startsWith('-');
  const [integer, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const whole = integer.replace(/^0+(?=\d)/, '');
  const decimals = fraction.replace(/0+$/, '');
  const magnitude = decimals ? `${whole}.${decimals}` : whole;
  return negative && magnitude !== '0' ? `-${magnitude}` : magnitude;
}

export function canPlotPrecisely(values: string[]): boolean {
  const represented = new Map<number, string>();
  for (const value of values) {
    const normalized = canonical(value);
    const coordinate = Number(value);
    if (normalized === null || !Number.isFinite(coordinate)) return false;
    const previous = represented.get(coordinate);
    if (previous !== undefined && previous !== normalized) return false;
    represented.set(coordinate, normalized);
  }
  return true;
}
