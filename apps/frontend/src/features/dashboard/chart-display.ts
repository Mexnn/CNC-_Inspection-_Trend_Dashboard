import { thaiDate, thaiLocalTimestamp } from './DashboardFilters';
import type { DashboardObservation } from './dashboard-types';
import { formatMeasurement } from '../process-capability/distribution-math';

// Axis tick labels are fixed at four decimal places; raw chart coordinates are unchanged.
export const formatChartTick = (value: number) => formatMeasurementValue(value);
export const chartTimestamp = (value: string|null) => {
 if(!value)return 'N/A';
 const [date, time] = value.split('T');
 return thaiLocalTimestamp(time ? `${date}T${time.slice(0, 5)}` : date);
};

/** Fixed precision is for display ONLY: numeric series and outlier checks retain raw values. */
export function formatMeasurementValue(value: string | number | null): string {
 if(value==null || ['NaN','Infinity','-Infinity'].includes(String(value))) return 'N/A';
 const raw=String(value).trim();
 if (!raw) return raw; // Missing is not numeric zero.
 const match=/^([+-]?)(\d+)(?:\.(\d+))?$/.exec(raw);
 if (!match) {
   const numeric=Number(raw);
   return Number.isFinite(numeric) && Math.abs(numeric) < 1e21 ? numeric.toFixed(4) : raw;
 }
 const [, sign, whole, decimals=''] = match;
 const fractional=decimals.padEnd(5,'0');
 const digits=BigInt(whole)*10_000n+BigInt(fractional.slice(0,4));
 const rounded=digits+(fractional[4]>='5'?1n:0n);
 return `${sign==='-' && rounded!==0n?'-':''}${rounded/10_000n}.${String(rounded%10_000n).padStart(4,'0')}`;
}

/** MIN/MAX labels use the same exact three-place rounding as the PCA display. */
export function formatSpecificationLimit(value: string | number | null): string {
 if(value==null || ['NaN','Infinity','-Infinity'].includes(String(value))) return 'N/A';
 const raw=String(value).trim();
 if(!raw) return raw;
 const formatted=formatMeasurement(raw);
 return formatted==='—' ? raw : formatted;
}

export function inspectionLabel(item:DashboardObservation){
 if(!item.inspection_date)return 'N/A';
 const times=item.inspection_times?.map(value=>value?.trim()).filter(Boolean).map(value=>value?.replace(/^(\d{1,2}:\d{2}):\d{2}(?:\.\d+)?$/, '$1')).join(' / ');
 return thaiDate(item.inspection_date)+(times?' '+times:'');
}

export function chartNumber(value:string|null){
 if(!value?.trim())return null;
 const number=Number(value);
 return Number.isFinite(number)?number:null;
}
