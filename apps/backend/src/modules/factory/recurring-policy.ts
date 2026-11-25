import { createHash } from 'node:crypto';
import { z } from 'zod';
import { originals } from './contracts.js';
import { sql, type ReadOperation } from './queries.js';
import type { Section } from '../dashboard/point-registry.js';

// Sec319: a policy candidate is not an authorization or a transport.
// The live entry point must obtain the exact policy from independently enrolled
// protected custody, and reserve the common source-wide lease before connecting.
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const positive=z.int().positive();
const ref=z.string().trim().min(1).max(256);
const station=z.enum(['center','arm','boom']);
const operation=z.string().refine(value=>Object.hasOwn(sql,value)||value==='projection-row');
const budget=z.strictObject({
  statements:positive, rows:positive, maxDocuments:positive.max(50),
  maxPages:positive, maxCost:z.number().positive(), maxEstimatedRows:positive,
  connectTimeoutMs:positive, statementTimeoutMs:positive,
  lockTimeoutMs:positive, idleTimeoutMs:positive, roundDeadlineMs:positive,
});
const schema=z.strictObject({
  scope:z.literal('factory-recurring-read-only-v1'),
  reference:ref, dbaReference:ref, sourcePinSha256:digest,
  authorizationSha256:digest, transportEvidenceSha256:digest,
  transport:z.enum(['approved-non-tls','verified-tls']),
  fromMs:z.int().nonnegative(), reviewByMs:positive,
  stations:z.array(station).min(1).max(3),
  operations:z.array(operation).min(1),
  concurrency:z.literal(1), intervalMs:z.literal(15000),
  minimumRoundSpacingMs:positive.min(15000),
  perRound:budget,
  rolling:z.discriminatedUnion('kind',[
    z.strictObject({kind:z.literal('not-required'), evidenceSha256:digest}),
    z.strictObject({kind:z.literal('rolling-window'), windowMs:positive,
      maxRounds:positive, maxStatements:positive, maxRows:positive}),
  ]),
  watermarkEvidenceSha256:digest.nullable(),
});

export type RecurringPolicy=z.infer<typeof schema>;
const stationOrder=['center','arm','boom'] as const;
function refuse(code:string):never {throw Error('FACTORY_RECURRING_'+code);}

/** Structural validation only. References/hashes do not establish custody or DBA consent. */
export function parseRecurringPolicy(input:unknown):RecurringPolicy {
  const result=schema.safeParse(input);
  if(!result.success)return refuse('POLICY_REQUIRED');
  const p=result.data,b=p.perRound;
  if(p.reviewByMs<=p.fromMs||
    p.stations.some((s,i)=>s!==stationOrder[i])||
    new Set(p.operations).size!==p.operations.length||
    b.statements<3||b.rows<3||
    b.connectTimeoutMs>=b.roundDeadlineMs||b.statementTimeoutMs>=b.roundDeadlineMs||
    b.lockTimeoutMs>b.statementTimeoutMs||b.idleTimeoutMs>b.roundDeadlineMs||
    (p.rolling.kind==='rolling-window'&&(
      p.rolling.maxStatements<b.statements||p.rolling.maxRows<b.rows||
      p.rolling.windowMs<p.minimumRoundSpacingMs)))
    return refuse('POLICY_BOUNDS');
  return p;
}

export function recurringPolicyDigest(input:unknown):string{
  return createHash('sha256').update(JSON.stringify(parseRecurringPolicy(input))).digest('hex');
}

export type RecurringRoundPlan=Readonly<{
  policySha256:string; sourcePinSha256:string; station:Section; original:number;
  lane:'historical'|'incremental'; startMs:number; deadlineMs:number;
  minimumRoundSpacingMs:number; limits:Readonly<RecurringPolicy['perRound']>;
  rolling:Readonly<RecurringPolicy['rolling']>;
  operations:readonly ReadOperation[];
}>;

/** No lifetime audit counter. Every round requires a durable source-wide admission
 * reservation, including rolling limits only when the DBA policy requires them.
 * The caller must not connect on the strength of this plan alone. */
export function planRecurringRound(input:unknown,request:{
  independentlyEnrolledPolicySha256:string; independentlyPinnedSourceSha256:string;
  station:Section; lane:'historical'|'incremental'; nowMs:number;
}):RecurringRoundPlan {
  const p=parseRecurringPolicy(input),policySha256=recurringPolicyDigest(p);
  if(policySha256!==request.independentlyEnrolledPolicySha256||
    p.sourcePinSha256!==request.independentlyPinnedSourceSha256)return refuse('ENROLLMENT_MISMATCH');
  const now=request.nowMs;
  if(!Number.isSafeInteger(now)||now<p.fromMs||now>=p.reviewByMs||
    p.reviewByMs-now<=p.perRound.connectTimeoutMs)return refuse('WINDOW');
  if(!p.stations.includes(request.station))return refuse('STATION_SCOPE');
  if(request.lane!=='historical'&&request.lane!=='incremental')return refuse('LANE');
  if(request.lane==='incremental'&&!p.watermarkEvidenceSha256)return refuse('WATERMARK_EVIDENCE_REQUIRED');
  return Object.freeze({
    policySha256,sourcePinSha256:p.sourcePinSha256,station:request.station,
    original:originals[request.station],lane:request.lane,startMs:now,
    deadlineMs:now+Math.min(p.perRound.roundDeadlineMs,p.reviewByMs-now),
    minimumRoundSpacingMs:p.minimumRoundSpacingMs,limits:Object.freeze({...p.perRound}),
    rolling:Object.freeze({...p.rolling}),operations:Object.freeze(p.operations as ReadOperation[]),
  });
}

/** Local per-round meter. Reserve a statement and its maximum result rows
 * before execution, including identity and EXPLAIN. Never refund ambiguity.
 * Source-wide admission, rolling accounting, timeout/cancellation and SQL
 * provenance are separate mandatory responsibilities of the actual reader. */
export function createRecurringRoundMeter(plan:RecurringRoundPlan,now=Date.now){
  let statements=0,rows=0,failed=false;
  function check(){
    const time=now();
    if(failed||!Number.isSafeInteger(time)||time<plan.startMs||time>=plan.deadlineMs)
      return refuse('ROUND_CLOSED');
  }
  return {
    reserve(operation:ReadOperation|'identity',maxRows:number){
      check();
      if((operation!=='identity'&&!plan.operations.includes(operation))||
        !Number.isSafeInteger(maxRows)||maxRows<1||
        statements>=plan.limits.statements||maxRows>plan.limits.rows-rows){
        failed=true;return refuse('ROUND_LIMIT');
      }
      statements++;rows+=maxRows;
    },
    fail(){failed=true;},
    usage(){return {statements,rows};},
    check,
  };
}