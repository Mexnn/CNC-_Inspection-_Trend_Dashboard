import { randomUUID, verify, type KeyObject } from 'node:crypto';
import { lstat, open, readFile, realpath, rename, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { centerDigest, prepareCenterCandidate, type CenterCandidate, type CenterFactoryExport, type CenterScope } from './center-factory.js';

type Approval = { capture:CenterFactoryExport; expected:string };
export type SignedCenterExport = { payload:Approval; signature:string };
type StoredCenter = { approval:SignedCenterExport; candidate:CenterCandidate };
const maximumBytes=64*1024*1024;
type PublicationSecurity={
  minimumGeneration:()=>number;
  assertPrivateDirectory:(directory:string)=>Promise<void>;
};

export function centerExportMessage(approval:Approval):Buffer {
  return Buffer.from('CNC_CENTER_FACTORY_EXPORT_V1\n'+centerDigest(approval),'utf8');
}

function missing(error:unknown):boolean {
  return !!error&&typeof error==='object'&&'code' in error&&error.code==='ENOENT';
}

/** The composition root supplies a private directory and an independently trusted source key. */
export function createCenterPublication(directory:string,scope:CenterScope,publicKey:KeyObject,security:PublicationSecurity){
  if(publicKey.type!=='public'||publicKey.asymmetricKeyType!=='ed25519')
    throw new Error('CENTER requires the pinned Ed25519 public key');
  const root=resolve(directory),target=join(root,'center-current.json'),lock=join(root,'center-publish.lock');
  const expectedScope={source:scope.source,forms:[...scope.forms].sort((a,b)=>a-b)};
  function checkGeneration(generation:number){
    const floor=security.minimumGeneration();
    if(!Number.isSafeInteger(floor)||floor<1||!Number.isSafeInteger(generation)||generation<floor)
      throw new Error('CENTER publication is behind the trusted generation floor');
  }
  function verifyApproval(approval:SignedCenterExport){
    const value=approval?.signature;
    if(typeof value!=='string'||!approval.payload||!/^[a-f0-9]{64}$/.test(approval.payload.expected))
      throw new Error('CENTER approval format invalid');
    const capture=approval.payload.capture;
    if(!Array.isArray(capture?.reports)||capture.reports.length>25_000||
      Buffer.byteLength(JSON.stringify(approval.payload))>maximumBytes/2)
      throw new Error('CENTER capture exceeds the intake budget');
    checkGeneration(capture.generation);
    const bytes=Buffer.from(value,'base64');
    if(bytes.length!==64||bytes.toString('base64')!==value||
      !verify(null,centerExportMessage(approval.payload),publicKey,bytes))
      throw new Error('CENTER approval signature invalid');
    if(capture?.source!==expectedScope.source||!Array.isArray(capture.forms)||
      centerDigest([...capture.forms].sort((a,b)=>a-b))!==centerDigest(expectedScope.forms))
      throw new Error('CENTER approval source scope mismatch');
  }
  async function assertRoot(){
    const info=await lstat(root);
    if(!info.isDirectory()||info.isSymbolicLink()||resolve(await realpath(root))!==root)
      throw new Error('CENTER publication directory is not the pinned private directory');
    await security.assertPrivateDirectory(root);
  }
  async function readStored():Promise<StoredCenter|null>{
    await assertRoot();
    try{
      const info=await lstat(target);
      if(!info.isFile()||info.isSymbolicLink()||info.size>maximumBytes)throw new Error('CENTER publication file invalid');
      const stored=JSON.parse(await readFile(target,'utf8')) as StoredCenter;
      verifyApproval(stored.approval);
      const {candidate}=stored;
      if(candidate?.generation!==stored.approval.payload.capture.generation||
        centerDigest(candidate)!==stored.approval.payload.expected)
        throw new Error('CENTER publication integrity mismatch');
      return stored;
    }catch(error){if(missing(error))return null;throw error;}
  }
  async function read():Promise<CenterCandidate|null>{return (await readStored())?.candidate??null;}
  async function publish(approval:SignedCenterExport):Promise<CenterCandidate>{
    verifyApproval(approval);
    await assertRoot();
    const owner=await open(lock,'wx',0o600);
    let pending:string|undefined;
    try{
      const stored=await readStored();
      const previous=stored?.candidate??null;
      const {capture,expected}=approval.payload;
      if(previous&&capture.generation<=previous.generation){
        if(capture.generation===previous.generation&&stored&&
          centerDigest(stored.approval.payload)===centerDigest(approval.payload))return previous;
        throw new Error('CENTER publication generation replay or conflict');
      }
      if(previous&&capture.capturedAt<previous.capturedAt)throw new Error('CENTER capture time moved backwards');
      const candidate=prepareCenterCandidate(expectedScope,previous,capture);
      if(centerDigest(candidate)!==expected)throw new Error('CENTER source-to-candidate parity mismatch');
      const encoded=Buffer.from(JSON.stringify({approval,candidate} satisfies StoredCenter));
      if(encoded.byteLength>maximumBytes)throw new Error('CENTER candidate exceeds publication budget');
      const next=join(root,'center-'+randomUUID()+'.tmp');
      const file=await open(next,'wx',0o600);
      pending=next;
      try{await file.writeFile(encoded);await file.sync();}finally{await file.close();}
      await rename(next,target);
      pending=undefined;
      if(process.platform!=='win32'){
        const parent=await open(root,'r');
        try{await parent.sync();}finally{await parent.close();}
      }
      const observed=await read();
      if(centerDigest(observed)!==expected)throw new Error('CENTER publication readback parity failed');
      return candidate;
    }finally{
      try{if(pending)await unlink(pending);}finally{
        await owner.close();
        await unlink(lock);
      }
    }
  }
  return {read,publish};
}

/** No timer is started until the authorized caller starts the local integration. */
export function createCenterPoller(
  publication:ReturnType<typeof createCenterPublication>,
  readExport:()=>Promise<SignedCenterExport|null>,
  now=Date.now,
){
  let active:Promise<'ready'|'stale'>|undefined;
  let interval:ReturnType<typeof setInterval>|undefined;
  let stale=true;
  function poll(){
    if(active)return active;
    active=(async()=>{
      try{
        const approval=await readExport();
        if(!approval)return 'stale' as const;
        await publication.publish(approval);
        return 'ready' as const;
      }catch{return 'stale' as const;}
    })().then(result=>{stale=result==='stale';return result;}).finally(()=>{active=undefined;});
    return active;
  }
  function stop(){
    if(interval)clearInterval(interval);
    interval=undefined;
  }
  return {
    poll,
    start(){
      if(!interval){
        interval=setInterval(()=>{void poll();},15_000);
        interval.unref();
        void poll();
      }
      return stop;
    },
    async snapshot(){
      const candidate=await publication.read();
      const age=candidate?now()-Date.parse(candidate.capturedAt):Infinity;
      return candidate?{candidate,stale:stale||age>=45_000||age < -5000}:null;
    },
  };
}
