import { thaiDate, thaiLocalTimestamp } from '../DashboardFilters';
import type { DashboardObservation } from '../dashboard-types';
import { formatMeasurement } from '../../process-capability/distribution-math';

export const formatChartTick = formatMeasurementValue;
export const chartTimestamp = (value: string|null) => {
 if(!value)return 'N/A';
 const [date, time] = value.split('T');
 return thaiLocalTimestamp(time ? `${date}T${time.slice(0, 5)}` : date);
};

/** Use the same three-place decimal rounding for all numeric measurement labels. */
export function formatMeasurementValue(value: string | number | null): string {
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
