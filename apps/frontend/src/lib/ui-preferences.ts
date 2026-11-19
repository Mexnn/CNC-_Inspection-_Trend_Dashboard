import { useEffect, useState } from 'react';

const prefix = 'dashboard-ui:v1:';
const key = (userId:string, name:string) => `${prefix}${encodeURIComponent(userId)}:${name}`;
export function readPreference<T>(userId:string | undefined, name:string, validate:(value:unknown)=>T | null, fallback:T):T {
 if (!userId) return fallback;
 try { const value=window.sessionStorage.getItem(key(userId,name)); return value===null ? fallback : validate(JSON.parse(value)) ?? fallback; }
 catch { return fallback; }
}
export function writePreference(userId:string | undefined, name:string, value:unknown) {
 if (!userId) return;
 try { window.sessionStorage.setItem(key(userId,name),JSON.stringify(value)); } catch { /* Storage may be unavailable. */ }
}
export function clearPreferences(userId:string) {
 try {
  const storage=window.sessionStorage, userPrefix=`${prefix}${encodeURIComponent(userId)}:`;
  for(let i=storage.length-1;i>=0;i--){const k=storage.key(i);if(k?.startsWith(userPrefix))storage.removeItem(k);}
 } catch { /* Storage may be unavailable. */ }
}
export function clearAllPreferences() {
 try {
  const storage=window.sessionStorage;
  for(let i=storage.length-1;i>=0;i--){const k=storage.key(i);if(k?.startsWith(prefix))storage.removeItem(k);}
 } catch { /* Storage may be unavailable. */ }
}
export function usePreference<T>(userId:string | undefined,name:string,validate:(value:unknown)=>T|null,fallback:T):[T,React.Dispatch<React.SetStateAction<T>>] {
 const [value,setValue]=useState(()=>readPreference(userId,name,validate,fallback));
 useEffect(()=>{writePreference(userId,name,value);},[userId,name,value]);
 return [value,setValue];
}
export const record = (v:unknown):v is Record<string,unknown> => !!v && typeof v==='object' && !Array.isArray(v);
export const textValue = (v:unknown) => typeof v==='string' && v.length<=300 ? v : '';
export { validDate } from './calendar-date';
