import { createHash } from 'node:crypto';
import { Client, type ClientConfig } from 'pg';
import { loadCentralEnv } from '../../config/load-env.js';
import type { Section } from '../dashboard/point-registry.js';
import {
  originals, formOriginal, originalId, type DefinitionSheet, type Field, type Form, type Original, type Page,
  type RawCell, type ReportSheet, type ReportVersion, type SourceEvidence,
} from './contracts.js';
import { identitySql, projectionSql, sql, type ReadOperation } from './queries.js';
import type { AuditBudget } from './audit-budget.js';
import { createRecurringRoundMeter, planRecurringRound, type RecurringRoundPlan, type RecurringPolicy } from './recurring-policy.js';

export type FactoryPin = { host:string; port:number; database:string; user:string; superuser:boolean };
export type ReadApproval = {
  reference:string; fromMs:number; untilMs:number;
  statements:number; rows:number; totalStatements:number; totalRows:number; rounds:number;
  cost:number; estimatedRows:number;
  originals:readonly Original[]; operations:readonly ReadOperation[];
  projectionColumns?:readonly string[];
};
export interface FactoryTransport {
  connect():Promise<void>;
  query<T>(statement:string, binds?:readonly unknown[]):Promise<T[]>;
  end():Promise<void>;
}
type RecurringDependencies = { policy:RecurringPolicy; policySha256:string; sourcePinSha256:string;
  admit:(plan:RecurringRoundPlan)=>{release:()=>void}; expectedSourceMarker?:string; historicalBackfill?:boolean; };
type FactoryDependencies = { config?:typeof loadCentralEnv; connect?:(options:ClientConfig)=>FactoryTransport; auditBudget?:AuditBudget;
  recurring?:RecurringDependencies };
type Identity = FactoryPin & { login:string; tls:boolean|null; read_only:string; token:string; marker?:string|null };
type Usage = { statements:number; rows:number };
type Receipt = Usage & { approvalReference:string; cumulative:Usage & { rounds:number }; rolledBack:true };
type ProjectionRow = { id:number; payload:Record<string,unknown>|null };
type ProjectionColumn = { id:number; name:string; type:string };
type SourceIndex = { id:number; relation:string; index:string; valid:boolean; definition:string };
type Keyed = { id:number; oversize?:boolean };
const maxId=2_147_483_647;
const integer=(n:number,min:number,max:number)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const columnPattern=/^(?:rep_top_id|rep_top_org|rev_no|def_top_id|deleted|edit_refer_status|sys_regist_time|sys_update_time|cluster_[0-9]+_[0-9]+_[a-z0-9]+)$/;
const operations = new Set<ReadOperation>([...Object.keys(sql) as (keyof typeof sql)[],'projection-row']);
const allowedOriginals = new Set<number>(Object.values(originals));
type Lease = Usage & { rounds:number; serialized:string };
const liveLeases=new Map<string,Lease>();
let liveBusy=false;

class ReaderError extends Error {}
const fail=(code:string):never=>{throw new ReaderError('FACTORY_'+code);};
function safeError(error:unknown,stage:string) {
  if(error instanceof ReaderError)return error;
  const code=typeof error==='object'&&error!==null&&'code' in error?error.code:null;
  const timeout=code==='57014'||code==='55P03'||code==='ETIMEDOUT'||
    (error instanceof Error&&/timeout|timed out/i.test(error.message));
  return new ReaderError('FACTORY_'+(timeout?'TIMEOUT':stage));
}
function validateApproval(a:ReadApproval,now:number) {
  if(!a.reference.trim() || !integer(a.fromMs,0,now)||!integer(a.untilMs,now+1,Number.MAX_SAFE_INTEGER)||
      !integer(a.statements,3,25)||!integer(a.rows,3,1000)||!integer(a.rounds,1,1000)||
      !integer(a.totalStatements,a.statements,a.rounds*25)||!integer(a.totalRows,a.rows,a.rounds*1000)||
      !Number.isFinite(a.cost)||a.cost<=0||!integer(a.estimatedRows,1,Number.MAX_SAFE_INTEGER)||
      !a.originals.length||a.originals.some(id=>!allowedOriginals.has(id))||
      !a.operations.length||a.operations.some(op=>!operations.has(op))||
      (a.projectionColumns && (a.projectionColumns.length>50||a.projectionColumns.some(name=>!columnPattern.test(name)))))
    fail('APPROVAL_REQUIRED');
}
function openClient(options:ClientConfig):FactoryTransport {
  const client=new Client(options);
  client.on('error',()=>{ /* A dropped connection also rejects the pending or next operation. */ });
  return {
    connect:async()=>{await client.connect();},
    query:async<T>(text:string, values:readonly unknown[]=[]) => (await client.query(text,[...values])).rows as T[],
    end:()=>client.end(),
  };
}
function validatePlan(rows:readonly {'QUERY PLAN':unknown}[], approval:ReadApproval) {
  const raw=rows[0]?.['QUERY PLAN'];
  if(rows.length!==1||!Array.isArray(raw)||raw.length!==1||!raw[0]?.Plan)
    throw new ReaderError('FACTORY_PLAN_RESPONSE');
  const nodes=[raw[0].Plan];
  while(nodes.length){
    const node=nodes.pop();
    if(!node||!Number.isFinite(node['Total Cost'])||node['Total Cost']<0||node['Total Cost']>approval.cost||
       !integer(node['Plan Rows'],0,approval.estimatedRows))fail('PLAN_LIMIT');
    if(node.Plans!==undefined){
      if(!Array.isArray(node.Plans))fail('PLAN_RESPONSE');
      nodes.push(...node.Plans);
    }
  }
}

export interface FactoryReadSession {
  readonly source:SourceEvidence;
  forms(station:Section,after?:number,size?:number):Promise<Page<Form>>;
  definitionSheets(formId:number,after?:number,size?:number):Promise<Page<DefinitionSheet>>;
  definitionFields(sheetId:number,after?:number,size?:number):Promise<Page<Field>>;
  reports(formId:number,after?:number,size?:number):Promise<Page<ReportVersion>>;
  lineage(original:number,after?:number,size?:number):Promise<Page<ReportVersion>>;
  reportSheets(reportId:number,after?:number,size?:number):Promise<Page<ReportSheet>>;
  cells(sheetId:number,after?:number,size?:number):Promise<Page<RawCell>>;
  projectionSchema(formId:number,after?:number,size?:number):Promise<Page<ProjectionColumn>>;
  projectionRow(formId:number,reportId:number,columns:readonly string[]):Promise<ProjectionRow|null>;
  sourceIndexes?(station:Section,after?:number,size?:number):Promise<Page<SourceIndex>>;
}

export const factoryPinDigest=(pin:FactoryPin)=>createHash('sha256').update(JSON.stringify([pin.host,pin.port,pin.database,pin.user])).digest('hex');
export const factoryAuditPinDigest=(pin:FactoryPin)=>createHash('sha256').update(JSON.stringify([factoryPinDigest(pin),pin.superuser])).digest('hex');
export const readApprovalDigest=(approval:ReadApproval)=>createHash('sha256').update(JSON.stringify(approval)).digest('hex');

/** A trusted audit caller supplies an independently approved pin and DBA approval. No startup or scheduler entry point. */
export function createFactoryReader(pin:FactoryPin,deps:FactoryDependencies={}) {
  const expected={...pin};
  const leases=deps.connect?new Map<string,Lease>():liveLeases;
  const configuration=deps.config??loadCentralEnv;
  const connect=deps.connect??openClient;
  let busy=false;
  async function execute<T>(input:ReadApproval, work:(session:FactoryReadSession)=>Promise<T>,
    recurring?:RecurringRoundPlan, signal?:AbortSignal):Promise<{ data:T; receipt:Receipt }> {
      if(busy||(!deps.connect&&liveBusy))fail('ROUND_OVERLAP');
      const approval=structuredClone(input);
      const start=Date.now();
      if(!recurring)validateApproval(approval,start);
      if(signal?.aborted)fail('CANCELLED');
      if(!recurring&&!deps.connect&&!deps.auditBudget)fail('DURABLE_AUDIT_BUDGET_REQUIRED');
      const meter=recurring?createRecurringRoundMeter(recurring):undefined;
      const limits=recurring?.limits;
      const tls=recurring&&deps.recurring?.policy.transport==='verified-tls';
      let env:ReturnType<typeof loadCentralEnv>;
      try {
        env=configuration();
        if(env.DATABASE_URL){
          const website=new URL(env.DATABASE_URL);
          if(website.hostname===expected.host&&Number(website.port||5432)===expected.port&&
             decodeURIComponent(website.pathname.slice(1))===expected.database)fail('WEBSITE_TARGET');
        }
      }catch(error){throw safeError(error,'CONFIGURATION');}
      const syncEnabled=recurring&&!deps.recurring?.historicalBackfill?'true':'false';
      if(env.FACTORY_DB_HOST!==expected.host||Number(env.FACTORY_DB_PORT)!==expected.port||
        env.FACTORY_DB_NAME!==expected.database||env.FACTORY_DB_USER!==expected.user||
        !env.FACTORY_DB_PASSWORD||env.FACTORY_SYNC_ENABLED!==syncEnabled||env.FACTORY_SYNC_INTERVAL_MS!=='15000')
        fail('PIN_OR_CONFIG');
      const pinKey=factoryPinDigest(expected);
      const leaseKey=pinKey+'|'+approval.reference;
      const serialized=JSON.stringify(approval);
      const emptyLease={serialized,statements:0,rows:0,rounds:0};
      const lease=recurring||deps.auditBudget?emptyLease:leases.get(leaseKey)??emptyLease;
      if(lease.serialized!==serialized)fail('APPROVAL_CHANGED');
      if(lease.rounds>=approval.rounds || lease.statements>=approval.totalStatements || lease.rows>=approval.totalRows)
        fail('CUMULATIVE_BUDGET');
      const deadline=recurring?.deadlineMs??Math.min(start+30_000,approval.untilMs);
      if(deadline-start<(limits?.connectTimeoutMs??3_000))fail('APPROVAL_WINDOW');
      const usage:Usage={statements:0,rows:0};
      let client:FactoryTransport|undefined;
      let begun=false, closed=false, inQuery=false;
      let stage='CONNECT';
      let failure:Error|undefined;
      let pending:Promise<unknown>|undefined;
      let timer:ReturnType<typeof setTimeout>|undefined;
      let closePromise:Promise<void>|undefined;
      let rollbackPromise:Promise<unknown>|undefined;
      let cancel:(()=>void)|undefined;
      const rollback=()=>rollbackPromise??=client!.query('ROLLBACK');
      const closeClient=()=>closePromise??=(client?.end()??Promise.resolve());
      const quota=()=>meter?approval.rows-meter.usage().rows:Math.min(approval.rows-usage.rows,approval.totalRows-lease.rows);
      const checkTime=()=>{if(signal?.aborted)fail('CANCELLED');if(closed||Date.now()>=deadline)fail('ROUND_DEADLINE');};
      async function counted<T>(statement:string,binds:readonly unknown[],maxRows:number,op:ReadOperation|'identity'):Promise<T[]>{
        checkTime();
        if(usage.statements>=approval.statements||lease.statements>=approval.totalStatements||quota()<maxRows)
          fail('BUDGET');
        meter?.reserve(op,maxRows);
        usage.statements++;lease.statements++;
        const rows=await client!.query<T>(statement,binds);
        usage.rows+=rows.length;lease.rows+=rows.length;
        if(rows.length>maxRows)fail('ROWS_EXCEEDED');
        checkTime();
        return rows;
      }

      let pages=0;
      const read = <R extends Keyed>(op:ReadOperation, statement:string, after:number, size:number,
         binds:(lookahead:number)=>readonly unknown[], verify:(row:R)=>boolean):Promise<Page<R>> => {
        if(inQuery){
          failure = new ReaderError('FACTORY_QUERY_OVERLAP');
          return Promise.reject(failure);
        }
        inQuery=true;
        const operation=(async()=>{
          try{
            checkTime();
            if(failure)throw failure;
            if(!approval.operations.includes(op))fail('OPERATION_SCOPE');
            if(limits&&++pages>limits.maxPages)fail('PAGE_LIMIT');
            if(!integer(after,-1,maxId)||!integer(size,1,100))fail('CURSOR');
            const max= Math.min(size,op==='forms'?32:op==='reports'||op==='lineage'?50:100);
            // Reserve one result row for EXPLAIN and one for keyset lookahead.
            const take=Math.min(max,quota()-2);
            if(take<1||usage.statements+2>approval.statements||lease.statements+2>approval.totalStatements)
              fail('BUDGET');
            const args=binds(take+1);
            stage='PLAN';
            validatePlan(await counted('EXPLAIN (FORMAT JSON) '+statement,args,1,op),approval);
            if(failure)throw failure;
            stage='QUERY';
            const rows=await counted<R>(statement,args,take+1,op);
            let previous=after;
            for(const row of rows){
              if(!integer(row.id,0,maxId)||row.id<=previous||row.oversize||!verify(row))fail('RESULT_INTEGRITY');
              previous=row.id;
            }
            const items=rows.slice(0,take);
            return {items,next:items.at(-1)?.id??after,done:rows.length<=take};
          }catch(error){
            failure=safeError(error,stage);
            throw failure;
          }finally{inQuery=false;}
        })();
        pending=operation;
        return operation;
      };

      let reservation:ReturnType<AuditBudget['reserve']>|undefined;
      let recurringReservation:{release:()=>void}|undefined;
      try{
        const {statements,rows,totalStatements,totalRows,rounds}=approval;
        if(recurring)recurringReservation=deps.recurring!.admit(recurring);
        else reservation=deps.auditBudget?.reserve(factoryAuditPinDigest(expected),readApprovalDigest(approval),
          {statements,rows,totalStatements,totalRows,rounds});
      }
      catch{fail(recurring?'RECURRING_ADMISSION_REFUSED':'DURABLE_AUDIT_BUDGET_REFUSED');}
      busy=true;
      if(!deps.connect)liveBusy=true;
      lease.rounds++;
      if(!recurring&&!deps.auditBudget)leases.set(leaseKey,lease);
      try{
        checkTime();
        client=connect({
          host:expected.host,port:expected.port,database:expected.database,user:expected.user,
          password:env.FACTORY_DB_PASSWORD,ssl:tls?{rejectUnauthorized:true}:false,connectionTimeoutMillis:limits?.connectTimeoutMs??3000,
          query_timeout:limits?.roundDeadlineMs??2400,
          application_name:recurring?'dashboard_factory_recurring_read':'dashboard_factory_phase01_read',
          options:`-c default_transaction_read_only=on -c statement_timeout=${limits?.statementTimeoutMs??2000} -c lock_timeout=${limits?.lockTimeoutMs??250} -c idle_in_transaction_session_timeout=${limits?.idleTimeoutMs??5000}`,
        });
        const expiration=new Promise<never>((_,reject)=>{
          const expire=(code:string)=>{
            closed=true;
            if(begun)void rollback().catch(()=>{});
            void closeClient().catch(()=>{});
            reject(new ReaderError(code));
          };
          cancel=()=>expire('FACTORY_CANCELLED');
          signal?.addEventListener('abort',cancel,{once:true});
          if(signal?.aborted)cancel();
          timer=setTimeout(()=>expire('FACTORY_ROUND_DEADLINE'), Math.max(1,deadline-Date.now()));
        });
        const run = async()=>{
          await client!.connect();
          checkTime();
          stage='BEGIN';
          await client!.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
          begun=true;
          stage='IDENTITY';
          const identityRows=await counted<Identity>(identitySql,[],1,'identity');
          const identity=identityRows[0];
          if(!identity||identity.host!==expected.host||identity.port!==expected.port||identity.database!==expected.database||
              identity.user!==expected.user||identity.login!==expected.user||identity.superuser!==expected.superuser||
              identity.tls!==Boolean(tls)||identity.read_only!=='on'||!identity.token||
              (recurring&&deps.recurring?.expectedSourceMarker!==undefined&&identity.marker!==deps.recurring.expectedSourceMarker))fail('IDENTITY');
          const source:SourceEvidence=Object.freeze({source:pinKey,snapshot:identity!.token,kind:'pinned-read-only'});
          const forms=new Map<number,Form>();
          const definitionSheets=new Set<number>();
          const versions=new Map<number,ReportVersion>();
          const lineageKeys=new Set<number>();
          const reportSheets=new Set<number>();
          const rejectScope=(code:string):never=>{
            throw failure=new ReaderError('FACTORY_'+code);
          };
          const requireForm=(id:number)=>forms.get(id)??rejectScope('FORM_SCOPE');
          const requireReport=(id:number)=>versions.get(id)??rejectScope('REPORT_SCOPE');
          const remember=(rows:readonly ReportVersion[])=>{
            for(const row of rows)versions.set(row.id,{...row});
          };
          const page=<R extends Keyed>(op:keyof typeof sql, key:number, after:number, size:number, validate:(row:R)=>boolean)=>
            read(op,sql[op],after,size,limit=>[key,after,limit],validate);
          const session:FactoryReadSession = Object.freeze<FactoryReadSession>({
            source,
            async forms(station,after=0,size=32){
              const origin=originals[station];
              if(!approval.originals.includes(origin))rejectScope('FORM_SCOPE');
              const result=await page<Form>('forms',origin,after,size,form=>form.id>0&&formOriginal(form)===origin);
              for(const form of result.items)forms.set(form.id,{...form});
              return result;
            },
            sourceIndexes(station,after=0,size=25){
              const origin=originals[station];
              if(!approval.originals.includes(origin))rejectScope('FORM_SCOPE');
              return page<SourceIndex>('source-indexes',origin,after,size,row=>row.id>0);
            },
            async definitionSheets(formId,after=0,size=100){
              requireForm(formId);
              const result=await page<DefinitionSheet>('definition-sheets',formId,after,size,row=>row.id>0&&row.formId===formId);
              result.items.forEach(sheet=>definitionSheets.add(sheet.id));
              return result;
            },
            async definitionFields(sheetId,after=-1,size=100){
              if(!definitionSheets.has(sheetId))rejectScope('SHEET_SCOPE');
              return page<Field>('definition-fields',sheetId,after,size,row=>row.sheetId===sheetId);
            },
            async reports(formId,after=0,size=50){
              requireForm(formId);
              const result=await page<ReportVersion>('reports',formId,after,size,row=>row.id>0&&row.formId===formId);
              remember(result.items);
              for(const row of result.items)lineageKeys.add(originalId(row));
              return result;
            },
            async lineage(original,after=0,size=50){
              if(!lineageKeys.has(original))rejectScope('LINEAGE_SCOPE');
              const result=await page<ReportVersion>('lineage',original,after,size,row=>row.id>0&&(row.id===original||row.original===original));
              remember(result.items);
              return result;
            },
            async reportSheets(reportId,after=0,size=100){
              requireForm(requireReport(reportId).formId);
              const result=await page<ReportSheet>('report-sheets',reportId,after,size,row=>row.id>0&&row.reportId===reportId);
              result.items.forEach(sheet=>reportSheets.add(sheet.id));
              return result;
            },
            async cells(sheetId,after=-1,size=100){
              if(!reportSheets.has(sheetId))rejectScope('SHEET_SCOPE');
              return page<RawCell>('cells',sheetId,after,size,row=>row.sheetId===sheetId);
            },
            async projectionSchema(formId,after=0,size=100){
              if(!requireForm(formId).projection)return {items:[],next:after,done:true};
              return page<ProjectionColumn>('projection-schema',formId,after,size,row=>row.id>0);
            },
            async projectionRow(formId,reportId,columns){
              if(!requireForm(formId).projection)return null;
              const expectedForm=requireForm(requireReport(reportId).formId);
              if(!columns.length||columns.length>50||columns.some(name=>!approval.projectionColumns?.includes(name)))
                rejectScope('PROJECTION_SCOPE');
              const p=await read<ProjectionRow>('projection-row',projectionSql(formId),0,1,
                limit=>[reportId,0,[...columns],limit,expectedForm.id],row=>row.id===reportId);
              if(!p.done)rejectScope('PROJECTION_IDENTITY');
              return p.items[0]??null;
            },
          });
          stage='CALLBACK';
          const data=await work(session);
          if(inQuery)fail('QUERY_NOT_AWAITED');
          if(failure)throw failure;
          checkTime();
          return data;
        };
        const data=await Promise.race([run(),expiration]);
        stage='ROLLBACK';
        await Promise.race([rollback(),expiration]);
        begun=false;
        return {data,receipt:{...usage,approvalReference:approval.reference,
          cumulative:reservation?.cumulative??{rounds:lease.rounds,statements:lease.statements,rows:lease.rows},rolledBack:true}};
      }catch(error){
        if(begun&&!closed){
          if(inQuery)await pending?.catch(()=>{});
          if(!closed)await rollback().catch(()=>{});
        }
        throw safeError(error,stage);
      }finally{
        closed=true;
        if(timer)clearTimeout(timer);
        if(cancel)signal?.removeEventListener('abort',cancel);
        try{await closeClient();reservation?.release();recurringReservation?.release();}catch{fail('CLOSE');}
        finally{
          busy=false;
          if(!deps.connect)liveBusy=false;
        }
      }
    }
  return {
    run: <T>(approval:ReadApproval,work:(session:FactoryReadSession)=>Promise<T>)=>execute(approval,work),
    runRecurring<T>(station:Section,lane:'historical'|'incremental',work:(session:FactoryReadSession)=>Promise<T>,signal?:AbortSignal){
      const trusted=deps.recurring;
      if(!trusted||trusted.sourcePinSha256!==factoryAuditPinDigest(expected))return fail('RECURRING_ENROLLMENT_REQUIRED');
      const plan=planRecurringRound(trusted.policy,{independentlyEnrolledPolicySha256:trusted.policySha256,
        independentlyPinnedSourceSha256:trusted.sourcePinSha256,station,lane,nowMs:Date.now()});
      // No Factory event/watermark SQL is certified yet. Refuse before admission or transport.
      if(lane==='incremental')return fail('INCREMENTAL_EVIDENCE_REQUIRED');
      const {statements,rows,maxCost, maxEstimatedRows}=plan.limits;
      return execute({reference:trusted.policy.reference,fromMs:plan.startMs,untilMs:plan.deadlineMs,
        statements,rows,totalStatements:statements,totalRows:rows,rounds:1,cost:maxCost,estimatedRows:maxEstimatedRows,
        originals:[plan.original as Original],operations:plan.operations},work,plan,signal);
    },
  };
}
