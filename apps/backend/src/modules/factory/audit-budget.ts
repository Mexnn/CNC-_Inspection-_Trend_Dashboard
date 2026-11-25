import {
  closeSync, constants, fsyncSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync, unlinkSync, writeFileSync,
  type BigIntStats,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { readMachineAuditEnrollment } from './audit-enrollment.js';

const roundLimits=z.strictObject({statements:z.int().min(3).max(25),rows:z.int().min(3).max(1000)});
const totals=z.strictObject({totalStatements:z.int().min(3).max(25_000),totalRows:z.int().min(3).max(1_000_000),
  rounds:z.int().min(1).max(1000)});
const limitsSchema=roundLimits.extend(totals.shape);
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const grant=z.strictObject({pin:digest,approval:digest});
const headerSchema=z.strictObject({version:z.literal(2),budgetId:z.uuid(),ceilings:totals});
const enrollmentSchema=headerSchema.extend({
  journalPath:z.string().min(1),journalIdentity:z.string().regex(/^\d+:[1-9]\d*:[1-9]\d*$/),
  grants:z.array(grant).min(1).max(1000),
});
const entrySchema=roundLimits.extend({...grant.shape,round:z.int().min(1).max(1000)});
type Limits=z.infer<typeof limitsSchema>;
type Usage={statements:number;rows:number;rounds:number};
export interface AuditBudget {
  reserve(pin:string,approval:string,limits:Limits):{cumulative:Usage;release:()=>void};
}

const samePath=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
function fileIdentity(stat:BigIntStats){
  if(!stat.isFile()||stat.nlink!==1n||stat.ino<=0n||stat.birthtimeNs<=0n)throw Error('AUDIT_BUDGET_FILE');
  return `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`;
}
export const auditJournalIdentity=(path:string)=>fileIdentity(lstatSync(path,{bigint:true}));

function parseLine<T>(schema:z.ZodType<T>,line:string,code:string):T{
  try{return schema.parse(JSON.parse(line));}
  catch{throw Error(code);}
}

/** Construct from independently trusted enrollment data. No journal is created,
 * relocated or selected from an approval, request, or environment override. */
export function createEnrolledAuditBudget(input:unknown):AuditBudget {
  const parsed=enrollmentSchema.safeParse(input);
  if(!parsed.success)throw Error('AUDIT_BUDGET_ENROLLMENT');
  const {journalPath,journalIdentity,ceilings,grants,budgetId}=parsed.data;
  if(!isAbsolute(journalPath)||!samePath(resolve(journalPath),journalPath)||
    new Set(grants.map(item=>item.pin+item.approval)).size!==grants.length)throw Error('AUDIT_BUDGET_ENROLLMENT');
  const lock=join(dirname(journalPath),'.factory-reader.lock');

  function verifyJournalPath(){
    if(!samePath(realpathSync.native(journalPath),journalPath)||auditJournalIdentity(journalPath)!==journalIdentity)
      throw Error('AUDIT_BUDGET_IDENTITY');
  }

  return {
    reserve(pin,approval,requested){
      const limits=limitsSchema.safeParse(requested);
      if(!limits.success||!grants.some(item=>item.pin===pin&&item.approval===approval))
        throw Error('AUDIT_BUDGET_GRANT');
      verifyJournalPath();
      let lockFd:number;
      try{lockFd=openSync(lock,'wx',0o600);}
      catch{throw Error('AUDIT_BUDGET_BUSY');}
      // Leave the lock in place if the process dies or reservation persistence
      // fails partway. Never open the source after an ambiguous charge.
      let lockIdentity:string;
      try{
        lockIdentity=fileIdentity(fstatSync(lockFd,{bigint:true}));
        writeFileSync(lockFd,JSON.stringify({budgetId,pid:process.pid,reservedAt:new Date().toISOString()})+'\n');
        fsyncSync(lockFd);
      }finally{closeSync(lockFd);}
      const release=()=>{
        if(auditJournalIdentity(lock)!==lockIdentity)throw Error('AUDIT_BUDGET_LOCK_IDENTITY');
        unlinkSync(lock);
      };
      let keepLock=false;
      try{
        const readFd=openSync(journalPath,'r');
        let records:string[];
        try{
          const stat=fstatSync(readFd,{bigint:true});
          if(fileIdentity(stat)!==journalIdentity||stat.size>512_000n)throw Error('AUDIT_BUDGET_FILE');
          const journal=readFileSync(readFd,'utf8');
          if(!journal.endsWith('\n'))throw Error('AUDIT_BUDGET_INCOMPLETE');
          records=journal.slice(0,-1).split('\n');
        }finally{closeSync(readFd);}
        const [headerLine,...entries]=records;
        const header=parseLine(headerSchema,headerLine,'AUDIT_BUDGET_INTEGRITY');
        if(header.budgetId!==budgetId||header.ceilings.totalStatements!==ceilings.totalStatements||
          header.ceilings.totalRows!==ceilings.totalRows||header.ceilings.rounds!==ceilings.rounds)
          throw Error('AUDIT_BUDGET_IDENTITY');
        const cumulative:Usage={statements:0,rows:0,rounds:0};
        for(const line of entries){
          const entry=parseLine(entrySchema,line,'AUDIT_BUDGET_INTEGRITY');
          cumulative.rounds++;
          if(entry.round!==cumulative.rounds)throw Error('AUDIT_BUDGET_INTEGRITY');
          cumulative.statements+=entry.statements;
          cumulative.rows+=entry.rows;
        }
        const {statements,rows,rounds,totalRows,totalStatements}=limits.data;
        cumulative.rounds++;
        cumulative.statements+=statements;
        cumulative.rows+=rows;
        if(cumulative.rounds>Math.min(ceilings.rounds,rounds)||
          cumulative.statements>Math.min(ceilings.totalStatements,totalStatements)||
          cumulative.rows>Math.min(ceilings.totalRows,totalRows))throw Error('AUDIT_BUDGET_EXHAUSTED');

        verifyJournalPath();
        const appendFd=openSync(journalPath,constants.O_WRONLY|constants.O_APPEND);
        try{
          if(fileIdentity(fstatSync(appendFd,{bigint:true}))!==journalIdentity)throw Error('AUDIT_BUDGET_IDENTITY');
          keepLock=true;
          writeFileSync(appendFd,JSON.stringify({round:cumulative.rounds,pin,approval,statements,rows})+'\n');
          fsyncSync(appendFd);
        }finally{closeSync(appendFd);}
        verifyJournalPath();
        let released=false;
        return {cumulative,release:()=>{if(!released){release();released=true;}}};
      }finally{if(!keepLock)release();}
    },
  };
}

/** The operator-facing entry point accepts no filesystem selector. */
export function openAuditBudget(...args:never[]):AuditBudget {
  if(args.length!==0)throw Error('AUDIT_BUDGET_ALTERNATE_PATH');
  return createEnrolledAuditBudget(readMachineAuditEnrollment());
}
