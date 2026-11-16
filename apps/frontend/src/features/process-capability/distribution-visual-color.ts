/** Proposed UI direction bands, independent of per-vehicle specification counts.
 * These visual parameters are not approved factory quality thresholds.
 */
export const GREEN_POSITION_MIN=0.25;
export const GREEN_POSITION_MAX=0.75;
export const VISUAL_REFERENCE_COLORS={center:'#16a34a',towardMin:'#d49b11',towardMax:'#dc2626'} as const;
export type DistributionVisualTone={
 stroke:string;status:'center'|'toward_min'|'toward_max';
 direction:'left'|'aligned'|'right';target:number;delta:number;offsetRatio:number;position:number;
};
export function visualTone(mean:number,min:number,max:number):DistributionVisualTone{
 if(![mean,min,max].every(Number.isFinite)||!(min<max))
  throw new Error('Cannot classify an invalid fitted distribution');
 const range=max-min,target=min+range/2,delta=mean-target;
 const position=(mean-min)/range,offsetRatio=delta/(range/2);
 if(![target,position,offsetRatio].every(Number.isFinite))
  throw new Error('Cannot classify an invalid fitted distribution');
 const direction=delta<0?'left':delta>0?'right':'aligned';
 // Algebraically equivalent position comparisons, without subtract/divide error
 // at decimal boundaries (e.g. 49.05 in [49,49.2]). No rounding or epsilon band.
 const status=mean<min+range*GREEN_POSITION_MIN?'toward_min':
  mean>min+range*GREEN_POSITION_MAX?'toward_max':'center';
 return {stroke:status==='toward_min'?VISUAL_REFERENCE_COLORS.towardMin:
  status==='toward_max'?VISUAL_REFERENCE_COLORS.towardMax:VISUAL_REFERENCE_COLORS.center,
  status,direction,target,delta,offsetRatio,position};
}
