import type { MeasurementSample } from './distribution-math';
export type DistributionGroupOption={id:string;label:string;components:Array<{id:string;label:string}>};
export type DistributionSnapshot={
 section:'center'|'arm';date:string;model:string;count:number;
 vehicles:Array<{reportId:string;serial:string;registeredAt:string}>;
 groups:Array<{id:string;label:string;components:Array<{id:string;label:string;samples:MeasurementSample[]}>}>;
};
