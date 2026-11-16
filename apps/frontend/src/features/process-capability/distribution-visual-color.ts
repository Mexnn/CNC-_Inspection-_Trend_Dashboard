/**
 * Direction of a fitted Normal curve relative to the specification midpoint.
 * Color is an explicit DISPLAY rule, not SPC, capability or root-cause analysis:
 *   RED   = at least one measured Actual is strictly outside MIN/MAX.
 *   YELLOW= all measured Actuals pass, but Mean is outside the central 50%
 *           of the full specification band (a UI-only, proposed warning zone).
 *   GREEN = all measured Actuals pass and Mean is within the central 50%.
 * Both MIN and MAX have identical visual warning rules.
 */
const GREEN='#16a34a';
const YELLOW='#d49b11';
const RED='#dc2626';
export const VISUAL_REFERENCE_COLORS={
 center:GREEN,nearLimit:YELLOW,outOfSpec:RED,
} as const;

export type DistributionVisualTone={
 stroke:string;
 status:'center'|'near_limit'|'out_of_spec';
 direction:'left'|'aligned'|'right';
 target:number;
 delta:number;
 offsetRatio:number;
};
export function visualTone(mean:number,min:number,max:number,belowMin:number,aboveMax:number):DistributionVisualTone{
 if(![mean,min,max,belowMin,aboveMax].every(Number.isFinite)||!(min<max)||
  !Number.isInteger(belowMin)||!Number.isInteger(aboveMax)||belowMin<0||aboveMax<0)
  throw new Error('Cannot classify an invalid fitted distribution');
 const target=min+(max-min)/2;
 const rawDelta=mean-target;
 const roundingNoise=16*Number.EPSILON*Math.max(1,Math.abs(mean),Math.abs(target));
 const delta=Math.abs(rawDelta)<=roundingNoise?0:rawDelta;
 const offsetRatio=delta/((max-min)/2);
 const direction=delta<0?'left':delta>0?'right':'aligned';
 const status=belowMin+aboveMax>0?'out_of_spec':
  Math.abs(offsetRatio)>0.5?'near_limit':'center';
 return {stroke:status==='out_of_spec'?RED:status==='near_limit'?YELLOW:GREEN,
  status,direction,target,delta,offsetRatio};
}
