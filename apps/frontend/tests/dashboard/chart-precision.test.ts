import { expect, it } from 'vitest';
import { canPlotPrecisely } from '../../src/features/dashboard/chart-precision';
it('rejects different decimal values that collapse to the same floating point coordinate',()=>{
 expect(canPlotPrecisely(['999999999.0000000001','999999999.0000000002'])).toBe(false);
 expect(canPlotPrecisely(['1.0','1.00','0','-0.0','2.5'])).toBe(true);
 expect(canPlotPrecisely(['not-a-number'])).toBe(false);
});

it('fixes measurement display to exactly four places without modifying raw values', async()=>{
 const {formatMeasurementValue, formatChartTick}=await import('../../src/features/dashboard/chart-display');
 expect(formatMeasurementValue('1')).toBe('1.0000');
 expect(formatMeasurementValue('12.34000000')).toBe('12.3400');
 expect(formatMeasurementValue('0.0000000000')).toBe('0.0000');
 expect(formatMeasurementValue('')).toBe('');
 expect(formatMeasurementValue('not recorded')).toBe('not recorded');
 expect(formatMeasurementValue('1.23495')).toBe('1.2350');
 expect(formatMeasurementValue('1.99995')).toBe('2.0000');
 expect(formatMeasurementValue('-0.00006')).toBe('-0.0001');
 expect(formatChartTick(380.004)).toBe('380.0040');
 expect(formatChartTick(380.005)).toBe('380.0050');
});

it('formats only specification limits to exactly three places with exact decimal rounding', async()=>{
 const {formatSpecificationLimit, formatMeasurementValue, chartNumber}=await import('../../src/features/dashboard/chart-display');
 expect(formatSpecificationLimit('1')).toBe('1.000');
 expect(formatSpecificationLimit('12.34000000')).toBe('12.340');
 expect(formatSpecificationLimit('1.2345')).toBe('1.235');
 expect(formatSpecificationLimit('-1.2345')).toBe('-1.235');
 expect(formatSpecificationLimit('49.9995000000')).toBe('50.000');
 expect(formatSpecificationLimit('-4.99e-4')).toBe('0.000');
 expect(formatSpecificationLimit('100000000.0014999999')).toBe('100000000.001');
 expect(formatSpecificationLimit(null)).toBe('N/A');
 expect(formatSpecificationLimit('')).toBe('');
 expect(formatSpecificationLimit('not recorded')).toBe('not recorded');
 expect(formatMeasurementValue('1.2345')).toBe('1.2345');
 expect(chartNumber('1.2345')).toBe(1.2345);
});
