import { thaiLocalTimestamp } from './DashboardFilters';

// Number.toString produces the shortest representation that round-trips to the same coordinate.
export const formatChartTick = (value: number) => value.toString();
export const chartTimestamp = (value: string) => {
 const [date, time] = value.split('T');
 return thaiLocalTimestamp(time ? `${date}T${time.slice(0, 8)}` : date);
};
