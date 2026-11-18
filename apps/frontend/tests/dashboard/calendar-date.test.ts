import { expect, it } from 'vitest';
import { validDate } from '../../src/lib/calendar-date';
it('validates canonical dates independently of UI preference storage',()=>{
 expect(validDate('2024-02-29')).toBe(true);
 expect(validDate('2026-02-29')).toBe(false);
 expect(validDate('2026-11-18')).toBe(true);
 expect(validDate('2026-13-01')).toBe(false);
});
