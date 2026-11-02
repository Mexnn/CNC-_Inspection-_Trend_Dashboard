import {expect,it} from 'vitest';
import {formatImportDate} from '../../src/features/user-import/user-import-date';

it('renders the factory Bangkok time instead of raw UTC ISO text',()=>{
 const formatted=formatImportDate('2026-10-29T23:56:26.704Z');
 expect(formatted).toContain('06:56');
 expect(formatted).not.toMatch(/Z|\.704/);
 expect(formatted).toMatch(/30/);
});
it('handles missing and invalid timestamps safely',()=>{
 expect(formatImportDate(null)).toBe('—');
 expect(formatImportDate('not-an-iso-date')).toBe('—');
});
