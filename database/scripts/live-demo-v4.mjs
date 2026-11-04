/**
 * Reproducible LOCAL MOCK ONLY low-NG dataset profile.
 * This module generates UPDATE statements for isolated TEMP expected tables,
 * never runs SQL or connects to a database. An operator must separately
 * verify the active Mock target, archive, and clean restore before replacement.
 *
 * All Source schema, Model/Serial references, timestamps, STD/MIN/MAX and
 * website tables remain unchanged. Only synthetic Actual/Choice values change.
 */
import {points,sections,fixtureProfile} from './model-v3.mjs';

export const scenarios = Object.freeze({
  center: Object.freeze({
    firstChoice:[3,7,14],
    secondChoice:[8,23,28],
    thirdChoice:[8],
    firstMeasurement:[8,17],
    expectedLatest30NG:7,
  }),
  arm: Object.freeze({
    firstChoice:[5,11,20],
    secondChoice:[12,27],
    thirdChoice:[11],
    firstMeasurement:[20,26],
    expectedLatest30NG:6,
  }),
});

const ints=(values)=>values.length?values.join(','):'-1';
const validNumericId=(value)=>{
  if(!Number.isSafeInteger(value)||value<1)throw new Error('Invalid synthetic primary key start');
  return value;
};

/** Applied ONLY to expected_ temporary candidate tables, before guarded swap. */
export function mutationSQL(){
  return sections.map(section=>{
    const profile=fixtureProfile.sections[section.name];
    const policy=scenarios[section.name];
    if(!policy)throw new Error('Unknown station in mock profile');
    const start=validNumericId(profile.primaryKeyStart);
    const slot=`((rep_top_id - ${start}) % 30)`;
    const measurements=points[section.name].filter(p=>p.kind==='measurement');
    const choices=points[section.name].filter(p=>p.kind==='choice');
    if(measurements.length===0||choices.length<3)throw new Error('Expected full inspection mapping');
    const sets=[
      ...measurements.map((point,i)=>{
        const within=`(${point.min} + ${point.max}) / 2`;
        const ng=`${point.max} + (${point.max} - ${point.min}) / 20`;
        return `${point.actual} = ${i===0
          ? `CASE WHEN ${slot} IN (${ints(policy.firstMeasurement)}) THEN ${ng} ELSE ${within} END`
          : within}`;
      }),
      ...choices.map((point,i)=>{
        const flags=[policy.firstChoice,policy.secondChoice,policy.thirdChoice][i]??[];
        const expr=`CASE WHEN ${slot} IN (${ints(flags)}) THEN 1 ELSE 0 END`;
        return `${point.actual} = ${point.actual.endsWith('_t')?`(${expr})::text`:expr}`;
      }),
    ];
    return `UPDATE expected_${section.table} SET\n  ${sets.join(',\n  ')};\n`;
  }).join('\n');
}
