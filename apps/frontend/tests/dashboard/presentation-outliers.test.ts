import { expect, it } from 'vitest';
import { presentationOutliers } from '../../src/features/dashboard/presentation-outliers';
import type { MeasurementItem } from '../../src/features/dashboard/dashboard-types';

it('creates three explicit demo outliers without changing the real/mock database response',()=>{
 const rows:MeasurementItem[]=Array.from({length:30},(_,i)=>({
  ordinal:i+1, rep_top_id:String(i+1), serial:'SER'+String(i+1),
  registered_at_local:'2026-10-27T12:00:00', actual:'10.5000000000',
  min:'10.0000000000',max:'11.0000000000',std_text:'10.5',outlier:false,spec_issue:null
 }));
 const input = JSON.stringify(rows);
 const preview=presentationOutliers(rows);
 expect(preview).toHaveLength(30);
 expect(preview.filter(row=>row.outlier)).toHaveLength(3);
 expect(preview.filter(row=>row.outlier).every(row=>Number(row.actual)<10||Number(row.actual)>11)).toBe(true);
 expect(preview.map(row=>row.serial)).toEqual(rows.map(row=>row.serial));
 expect(JSON.stringify(rows)).toBe(input);
 expect(presentationOutliers(rows)).toEqual(preview);
});
it('does not manufacture outliers when there are too few rows or invalid bounds',()=>{
 const bad:MeasurementItem={ordinal:1,rep_top_id:'1',serial:'sample',registered_at_local:'2026-10-27T12:00:00',actual:'12',min:'12',max:'11',std_text:'0',outlier:null,spec_issue:'INVALID_BOUNDS'};
 expect(presentationOutliers([bad,bad,bad])).toEqual([bad,bad,bad]);
 expect(presentationOutliers([bad])).toEqual([bad]);
});
