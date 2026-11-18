/** Share one server-backed check across simultaneous 401 responses. */
export function createExpiryVerifier<T>(check:()=>Promise<T|null>, onExpired:()=>void):()=>Promise<void> {
 let inFlight:Promise<void>|null=null;
 return () => {
  if(!inFlight) inFlight=(async()=>{
   try { if(await check()===null) onExpired(); }
   catch { /* Offline and uncertain rotation do not prove expiration. */ }
  })().finally(()=>{inFlight=null;});
  return inFlight;
 };
}
