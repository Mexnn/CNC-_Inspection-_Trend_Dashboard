import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { assertPrivateFile, writePrivateFile } from '../../scripts/local-config.mjs';
import { openAuditBudget } from '../modules/factory/audit-budget.js';
import { runFactoryAudit, type AuditRequest } from '../modules/factory/factory-audit.js';
import { createFactoryReader, factoryAuditPinDigest, readApprovalDigest, type ReadApproval } from '../modules/factory/reader.js';
import type { ReadOperation } from '../modules/factory/queries.js';

const id=z.int().min(1).max(2_147_483_647);
const cursor=id.min(0);
const station=z.enum(['center','arm','boom']);
const envelope=z.strictObject({
  scope:z.literal('Sec298-approved-Phase01-read-only'), dbaReference:z.string().trim().min(1),
  ownerReference:z.string().trim().min(1), transport:z.literal('sec299-approved-non-tls'),
  pin:z.strictObject({host:z.string().min(1),port:z.int().min(1).max(65535),database:z.string().min(1),user:z.string().min(1),superuser:z.boolean()}),
  approval:z.strictObject({
    reference:z.string().min(1),fromMs:z.int().nonnegative(),untilMs:z.int().positive(),
    statements:z.int(),rows:z.int(),totalStatements:z.int(),totalRows:z.int(),rounds:z.int(),
    cost:z.number(),estimatedRows:z.int(),originals:z.array(z.union([z.literal(893),z.literal(1394),z.literal(1389)])),
    operations:z.array(z.string()),projectionColumns:z.array(z.string()).optional(),
  }),
  request:z.union([
    z.strictObject({station,target:z.enum(['forms','indexes']),after:cursor}),
    z.strictObject({station,target:z.literal('definition'),formId:id,projection:z.boolean()}),
    z.strictObject({station,target:z.literal('report'),formId:id,afterReportId:cursor}),
  ]),
});

async function main(){
  const [mode,path,...extra]=process.argv.slice(2);
  const code=resolve(fileURLToPath(new URL('../../../../',import.meta.url)));
  if(extra.length||(mode!=='--plan'&&mode!=='--execute-approved-round')||!path||!isAbsolute(path)||
    resolve(path).toLowerCase().startsWith(code.toLowerCase()))throw Error('FACTORY_AUDIT_PRIVATE_APPROVAL_REQUIRED');
  assertPrivateFile(path,true);
  const file=envelope.parse(JSON.parse(readFileSync(path,'utf8')));
  const approval:ReadApproval={...file.approval,operations:file.approval.operations as ReadOperation[]};
  const grant={pin:factoryAuditPinDigest(file.pin),approval:readApprovalDigest(approval)};
  if(mode==='--plan'){
    process.stdout.write(JSON.stringify({status:'plan',grant,station:file.request.station,target:file.request.target})+'\n');
    return;
  }
  const reader=createFactoryReader(file.pin,{auditBudget:openAuditBudget()});
  const result=await runFactoryAudit(reader,approval,file.request as AuditRequest);
  const bytes=JSON.stringify(result.data);
  const evidenceSha256=createHash('sha256').update(bytes).digest('hex');
  const evidenceName=`audit-${grant.approval.slice(0,12)}-${result.receipt.cumulative.rounds}.private.json`;
  writePrivateFile(resolve(dirname(path),evidenceName),bytes);
  process.stdout.write(JSON.stringify({receipt:result.receipt,station:file.request.station,target:file.request.target,
    evidenceSha256,evidenceName})+'\n');
}

main().catch(error=>{
  const code=error instanceof Error&&/^(?:FACTORY|AUDIT_BUDGET)_[A-Z_]+$/.test(error.message)?error.message:'FACTORY_AUDIT_REFUSED';
  process.stderr.write(code+'\n');
  process.exitCode=1;
});
