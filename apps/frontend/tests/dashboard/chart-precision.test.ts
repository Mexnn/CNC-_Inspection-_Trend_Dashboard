import { expect, it } from 'vitest';
import { canPlotPrecisely } from '../../src/features/dashboard/charts/chart-precision';
it('rejects different decimal values that collapse to the same floating point coordinate',()=>{
 expect(canPlotPrecisely(['999999999.0000000001','999999999.0000000002'])).toBe(false);
 expect(canPlotPrecisely(['1.0','1.00','0','-0.0','2.5'])).toBe(true);
 expect(canPlotPrecisely(['not-a-number'])).toBe(false);
});

it('renders measurement values and axis ticks with the same exact three-place rounding', async()=>{
 const {formatMeasurementValue, formatChartTick, chartNumber}=await import('../../src/features/dashboard/charts/chart-display');
 expect(formatMeasurementValue('85.0020')).toBe('85.002');
 expect(formatMeasurementValue('1')).toBe('1.000');
 expect(formatMeasurementValue('12.34000000')).toBe('12.340');
 expect(formatMeasurementValue('1.2345')).toBe('1.235');
 expect(formatMeasurementValue('-1.2345')).toBe('-1.235');
 expect(formatMeasurementValue('49.9995000000')).toBe('50.000');
 expect(formatMeasurementValue('-4.99e-4')).toBe('0.000');
 expect(formatMeasurementValue('100000000.0014999999')).toBe('100000000.001');
 expect(formatMeasurementValue(null)).toBe('N/A');
 expect(formatMeasurementValue('')).toBe('');
 expect(formatMeasurementValue('not recorded')).toBe('not recorded');
 expect(formatChartTick(380.004)).toBe('380.004');
 expect(formatChartTick(380.005)).toBe('380.005');
 expect(chartNumber('1.2345')).toBe(1.2345);
});
