type SafeCode = 'CLIENT_RUNTIME_ERROR' | 'CLIENT_UNHANDLED_REJECTION' | 'CLIENT_API_FAILURE';
type SafeComponent = 'app' | 'dashboard' | 'auth' | 'users' | 'user_import' | 'system_errors';
type SafeEvent = { code:SafeCode; component:SafeComponent; route:string };

const key='cnc.system-errors.pending.v1';
const maxQueue=200; // Bounded because browser storage is finite and may be disabled.
const allowedCodes=new Set(['CLIENT_RUNTIME_ERROR','CLIENT_UNHANDLED_REJECTION','CLIENT_API_FAILURE']);
const allowedComponents=new Set(['app','dashboard','auth','users','user_import','system_errors']);
let queue:SafeEvent[]=[];
let initialized=false;
let flushing=false;
let retryAfter=0;
let installed=false;

function safeRoute(){
 const path=window.location.pathname;
 return /^\/[a-z/-]{0,100}$/.test(path)?path:'/';
}
function isEvent(value:unknown):value is SafeEvent {
 if(!value || typeof value!=='object')return false;
 const data=value as Record<string,unknown>;
 return typeof data.code==='string'&&allowedCodes.has(data.code) &&
   typeof data.component==='string'&&allowedComponents.has(data.component) &&
   typeof data.route==='string'&&/^\/[a-z/-]{0,100}$/.test(data.route);
}
function restore(){
 if(initialized)return;
 initialized=true;
 try{
  const stored=window.sessionStorage.getItem(key);
  const parsed:unknown=stored?JSON.parse(stored):[];
  if(Array.isArray(parsed))queue=parsed.filter(isEvent).slice(-maxQueue);
 }catch{queue=[];}
}
function save(){
 try { window.sessionStorage.setItem(key,JSON.stringify(queue)); }
 catch { /* Private browsing/storage policy: in-memory queue survives until tab closes. */ }
}
async function flush(){
 if(typeof window==='undefined')return;
 restore();
 if(flushing || !queue.length || Date.now()<retryAfter)return;
 flushing=true;
 try {
  const csrf=await fetch('/api/v1/auth/csrf',{credentials:'same-origin',cache:'no-store'});
  if(!csrf.ok){retryAfter=Date.now()+30_000;return;}
  const data:unknown=await csrf.json();
  const token=data&&typeof data==='object'&&'csrfToken' in data ? data.csrfToken : null;
  if(typeof token!=='string'){retryAfter=Date.now()+30_000;return;}
  while(queue.length){
   const response=await fetch('/api/v1/telemetry/client-errors',{
    method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'Content-Type':'application/json','X-CSRF-Token':token},
    body:JSON.stringify(queue[0]),
   });
   if(response.status!==202){
    // Respect server anti-abuse limits; never silently mark an undelivered event as saved.
    retryAfter=Date.now()+(response.status===429?900_000:30_000);
    return;
   }
   queue.shift();
   save();
  }
 }catch{retryAfter=Date.now()+30_000;}
 finally{flushing=false;}
}
export function reportClientError(code:SafeCode,component:SafeComponent='app'){
 if(typeof window==='undefined')return;
 restore();
 if(queue.length>=maxQueue){
  // Prevent uncontrolled browser storage use. An unrecoverable overflow cannot be hidden.
  console.warn('System error telemetry queue full; oldest unsent event was discarded');
  queue.shift();
 }
 queue.push({code,component,route:safeRoute()});
 save();
 void flush();
}
export function installClientTelemetry(){
 if(typeof window==='undefined'||installed)return;
 installed=true;
 restore();
 window.addEventListener('error',()=>reportClientError('CLIENT_RUNTIME_ERROR'));
 window.addEventListener('unhandledrejection',()=>reportClientError('CLIENT_UNHANDLED_REJECTION'));
 window.addEventListener('online',()=>{retryAfter=0;void flush();});
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void flush();});
 window.setInterval(()=>{void flush();},60_000);
 void flush();
}
