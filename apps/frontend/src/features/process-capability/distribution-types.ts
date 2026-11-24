import type { MeasurementSample } from './distribution-math';
import type { DashboardSourceMetadata, SectionId } from '../dashboard/dashboard-types';
export type DistributionGroupOption={id:string;label:string;components:Array<{id:string;label:string}>};
export type DistributionSnapshot=DashboardSourceMetadata & {
 section:SectionId;model:string;count:number;
 vehicles:Array<{reportId:string;serial:string;registeredAt:string}>;
 groups:Array<{id:string;label:string;components:Array<{id:string;label:string;samples:MeasurementSample[]}>}>;
};
