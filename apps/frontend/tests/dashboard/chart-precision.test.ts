import { expect, it } from 'vitest';
import { canPlotPrecisely } from '../../src/features/dashboard/chart-precision';
it('rejects different decimal values that collapse to the same floating point coordinate',()=>{
 expect(canPlotPrecisely(['999999999.0000000001','999999999.0000000002'])).toBe(false);
 expect(canPlotPrecisely(['1.0','1.00','0','-0.0','2.5'])).toBe(true);
 expect(canPlotPrecisely(['not-a-number'])).toBe(false);
});
