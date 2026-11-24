import type { Point } from './point-registry.js';

export type ChoiceStorage = 'legacy-zero-ok' | 'canonical-one-ok' | 'versioned-boom-mirror';

export function choiceValueSql(point: Point, storage: ChoiceStorage = 'legacy-zero-ok'): string {
  const column = '"' + point.actual + '"';
  const legacy = `CASE ${column} WHEN '0' THEN 1 WHEN '1' THEN 0 END`;
  const canonical = `CASE ${column} WHEN '1' THEN 1 WHEN '0' THEN 0 END`;
  if (storage === 'canonical-one-ok') return canonical;
  if (storage === 'versioned-boom-mirror') {
    return `CASE WHEN source_mapping LIKE 'choice-v2:%' THEN ${canonical} WHEN source_mapping ~ '^[a-f0-9]{64}:[a-f0-9]{64}$' THEN ${legacy} END`;
  }
  return legacy;
}
