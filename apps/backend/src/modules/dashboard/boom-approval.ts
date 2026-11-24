import { createHash, verify, type KeyObject } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { validBoomModelEvidence, type BoomDestination, type BoomMirrorCandidate } from './boom-mirror-gate.js';
import { boomFormLimit, coversBoomFormHistory } from './boom-mapping.js';
import { boomCodec, boomTransform, type BoomFactoryIdentity } from './boom-snapshot.js';

const sha=z.string().regex(/^[a-f0-9]{64}$/);
const label=z.string().min(1).max(512);
const integer=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const model=z.strictObject({count:integer,digest:sha}).refine(validBoomModelEvidence);
const endpoint={host:label,port:z.number().int().min(1).max(65535),database:label};
const receiptSchema=z.strictObject({
  codec:z.literal(boomCodec),transform:z.literal(boomTransform),origin:z.literal('factory'),station:z.literal('boom'),
  source:z.strictObject({...endpoint,user:label}),
  destination:z.strictObject({...endpoint,username:label,owner:label,marker:label}),
  sourceAt:z.iso.datetime(),expiresAt:z.iso.datetime(),sourceState:z.enum(['fresh','stale']),
  cursor:label,generation:integer.min(1),mappingDigest:sha,lineageDigest:sha,
  coverage:z.strictObject({
    endOfSource:z.literal(true),formIds:z.array(integer.min(1)).max(boomFormLimit).refine(coversBoomFormHistory),
    reportVersions:integer,
  }),
  models:z.strictObject({'13T':model,'20T':model,'25T':model,'35T':model}),
  counts:z.strictObject({eligible:integer,ineligible:integer,quarantined:integer,deleted:integer}),
});

export type SignedBoomApproval = {body:string;signature:string};
export type BoomSourceStatus = {state:'fresh'|'stale';sourceAt:string};
export type BoomDashboardCandidate = Omit<BoomMirrorCandidate,'approvedSnapshot'|'factory'> & {
  factory:BoomFactoryIdentity;
  approvalKey:KeyObject;
  // Trusted server configuration must independently attest Sec266 station acceptance.
  stationReleased:()=>boolean;
  approval:()=>SignedBoomApproval|undefined;
};

export function verifyBoomApproval(
  receipt:SignedBoomApproval|undefined, key:KeyObject, source:BoomFactoryIdentity,
  destination:BoomDestination, now=Date.now(),
) {
  if(!receipt || typeof receipt.body!=='string'||typeof receipt.signature!=='string'||
     key?.type!=='public'||key.asymmetricKeyType!=='ed25519'||receipt.body.length>8192||
     !/^[A-Za-z0-9_-]{86}$/.test(receipt.signature))return null;
  try {
    const bytes=Buffer.from(receipt.body,'utf8');
    if(!verify(null,bytes,key,Buffer.from(receipt.signature,'base64url')))return null;
    const parsed=receiptSchema.safeParse(JSON.parse(receipt.body));
    if(!parsed.success)return null;
    const value=parsed.data;
    const captured=Date.parse(value.sourceAt),expires=Date.parse(value.expiresAt);
    const {eligible,ineligible,quarantined}=value.counts;
    if(!isDeepStrictEqual(value.source,source)||!isDeepStrictEqual(value.destination,destination)||
       !Number.isFinite(captured)||!Number.isFinite(expires)||captured>now||expires<=now||
       Object.values(value.models).reduce((n,item)=>n+item.count,0)!==eligible ||
       eligible+ineligible+quarantined>value.coverage.reportVersions)return null;
    const sourceStatus:BoomSourceStatus={
      state:value.sourceState==='stale'||now-captured>=30_000 ? 'stale':'fresh',
      sourceAt:value.sourceAt,
    };
    return {
      id:createHash('sha256').update(bytes).digest('hex'),
      models:value.models,
      sourceStatus,
    };
  } catch {
    return null;
  }
}
