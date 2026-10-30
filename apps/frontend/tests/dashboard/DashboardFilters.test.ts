import { expect, it } from 'vitest';
import { thaiDate, thaiLocalTimestamp } from '../../src/features/dashboard/DashboardFilters';
it('formats Bangkok wall dates as Buddhist years without shifting the day',()=>{
 expect(thaiDate('2026-10-27')).toBe('27/10/2569');
 expect(thaiLocalTimestamp('2026-10-27T23:59:59.000000')).toBe('27/10/2569 23:59:59.000000');
 expect(thaiLocalTimestamp('2026-10-28T00:00:00.000000')).toBe('28/10/2569 00:00:00.000000');
});
