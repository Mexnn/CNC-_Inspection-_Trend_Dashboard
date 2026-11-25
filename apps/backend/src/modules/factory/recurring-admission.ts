import {closeSync, constants, fsyncSync, fstatSync, openSync, readSync, realpathSync, writeFileSync, unlinkSync} from 'node:fs';
import {dirname, isAbsolute, join, resolve} from 'node:path';
import {z} from 'zod';
import {auditJournalIdentity} from './audit-budget.js';
import type {RecurringRoundPlan} from './recurring-policy.js';

const sha=z.string().regex(/^[a-f0-9]{64}$/);
const record=z.strictObject({policy:sha, startMs:z.int().nonnegative(),statements:z.int().positive(),rows:z.int().positive()});
const header=z.strictObject({version:z.literal(1),sourcePinSha256:sha});
export type RecurringJournalAnchor={
  auditJournalPath:string; auditJournalIdentity:string; journalPath:string; journalIdentity:string; sourcePinSha256:string;
};
const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const fail=(code:string):never=>{throw Error('FACTORY_RECURRING_'+code);};
function checkFile(path:string,identity:string){
  if(!isAbsolute(path)||!same(resolve(path),path)||!same(realpathSync.native(path),path)||
    auditJournalIdentity(path)!==identity)fail('JOURNAL_IDENTITY');
}
const fdIdentity=(fd:number)=>{
  const s=fstatSync(fd,{bigint:true});
  if(!s.isFile()||s.nlink!==1n||s.ino<=0n||s.birthtimeNs<=0n)fail('JOURNAL_IDENTITY');
  return `${s.dev}:${s.ino}:${s.birthtimeNs}`;
};

const recordLimit=4096;
function readAt(fd:number,length:number,position:number){
  const bytes=Buffer.allocUnsafe(length);
  let used=0;
  while(used<length){
    const n=readSync(fd,bytes,used,length-used,position+used);
    if(n===0)fail('JOURNAL_INCOMPLETE');
    used+=n;
  }
  return bytes;
}
function journalHeader(fd:number,pin:string){
  const size=fstatSync(fd).size;
  if(!Number.isSafeInteger(size)||size<1||readAt(fd,1,size-1)[0]!==10)fail('JOURNAL_INCOMPLETE');
  const first=readAt(fd,Math.min(size,recordLimit),0);
  const newline=first.indexOf(10);
  if(newline<1||header.parse(JSON.parse(first.subarray(0,newline).toString('utf8'))).sourcePinSha256!==pin)
    fail('JOURNAL_SOURCE');
  return {size,headerEnd:newline};
}
/** The protected append-only journal can grow over years. Read the header
 * and only the tail required by the current rolling window, not all history. */
function* recentRecords(fd:number,size:number,headerEnd:number){
  let end=size-1;
  while(end>headerEnd){
    const start=Math.max(headerEnd+1,end-recordLimit);
    const bytes=readAt(fd,end-start,start);
    const previous=bytes.lastIndexOf(10);
    if(previous<0&&start!==headerEnd+1)fail('JOURNAL_RECORD_SIZE');
    yield record.parse(JSON.parse(bytes.subarray(previous+1).toString('utf8')));
    end=previous<0?headerEnd:start+previous;
  }
}

/** Independently enrolled local paths only. Uses the exact Sec317 audit lock,
 * not a per-policy or per-station lock. No creation/reset of either journal.
 * A process crash leaves the common lock for the existing reviewed recovery. */
export function createRecurringAdmission(input:RecurringJournalAnchor,now=Date.now){
  const a=Object.freeze({...input});
  if(!sha.safeParse(a.sourcePinSha256).success||!same(dirname(a.auditJournalPath),dirname(a.journalPath))||
    same(a.auditJournalPath,a.journalPath)||a.auditJournalIdentity===a.journalIdentity)fail('JOURNAL_ANCHOR');
  const verify=()=>{
    checkFile(a.auditJournalPath,a.auditJournalIdentity);
    checkFile(a.journalPath,a.journalIdentity);
  };
  verify();
  const initial=openSync(a.journalPath,'r');
  try{if(fdIdentity(initial)!==a.journalIdentity)fail('JOURNAL_IDENTITY');journalHeader(initial,a.sourcePinSha256);}
  finally{closeSync(initial);}
  const lock=join(dirname(a.auditJournalPath),'.factory-reader.lock');
  const reserve=(plan:RecurringRoundPlan)=>{
    if(plan.sourcePinSha256!==a.sourcePinSha256)fail('SOURCE_PIN');
    verify();
    const time=now();
    if(!Number.isSafeInteger(time)||time<plan.startMs||time>=plan.deadlineMs)fail('ADMISSION_WINDOW');
    let fd:number;
    try{fd=openSync(lock,'wx',0o600);}catch{return fail('SOURCE_BUSY');}
    let identity:string;
    try{
      identity=fdIdentity(fd);
      writeFileSync(fd,JSON.stringify({kind:'recurring',source:a.sourcePinSha256,pid:process.pid,reservedAt:new Date(time).toISOString()})+'\n');
      fsyncSync(fd);
    }finally{closeSync(fd);}
    let released=false;
    const release=()=>{
      if(released)return;
      if(auditJournalIdentity(lock)!==identity)fail('LOCK_IDENTITY');
      unlinkSync(lock);released=true;
    };
    let keep=false;
    try{
      verify();
      const readFd=openSync(a.journalPath,'r');
      let previous=-1,rounds=0,statements=0,rows=0;
      const rolling=plan.rolling;
      try{
        if(fdIdentity(readFd)!==a.journalIdentity)fail('JOURNAL_IDENTITY');
        const {size,headerEnd}=journalHeader(readFd,a.sourcePinSha256);
        let newest=time;
        for(const r of recentRecords(readFd,size,headerEnd)){
          if(r.startMs>newest)fail('CLOCK_OR_JOURNAL_ORDER');
          newest=r.startMs;
          if(previous<0)previous=r.startMs;
          if(rolling.kind==='not-required'||r.startMs<=time-rolling.windowMs)break;
          rounds++;statements+=r.statements;rows+=r.rows;
          if(!Number.isSafeInteger(statements)||!Number.isSafeInteger(rows))fail('JOURNAL_TOTAL');
        }
      }finally{closeSync(readFd);}
      if(previous>=0&&time-previous<plan.minimumRoundSpacingMs)fail('SPACING');
      if(rolling.kind==='rolling-window'&&(rounds+1>rolling.maxRounds||
        statements+plan.limits.statements>rolling.maxStatements||rows+plan.limits.rows>rolling.maxRows))fail('ROLLING_LIMIT');
      if(now()>=plan.deadlineMs)fail('ADMISSION_WINDOW');
      const append=openSync(a.journalPath,constants.O_WRONLY|constants.O_APPEND);
      try{
        if(fdIdentity(append)!==a.journalIdentity)fail('JOURNAL_IDENTITY');
        keep=true;
        writeFileSync(append,JSON.stringify({policy:plan.policySha256,startMs:time,
          statements:plan.limits.statements,rows:plan.limits.rows})+'\n');
        fsyncSync(append);
      }finally{closeSync(append);}
      verify();
      return {release};
    }finally{if(!keep)release();}
  };
  const nextStartMs=(spacing:number)=>{
    verify();
    const fd=openSync(a.journalPath,'r');
    try{
      if(fdIdentity(fd)!==a.journalIdentity)fail('JOURNAL_IDENTITY');
      const {size,headerEnd}=journalHeader(fd,a.sourcePinSha256);
      const latest=recentRecords(fd,size,headerEnd).next().value;
      return latest?latest.startMs+spacing:0;
    }finally{closeSync(fd);}
  };
  return Object.assign(reserve,{nextStartMs});
}
