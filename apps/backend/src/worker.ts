import { prepareWebsiteStartup,websiteStartupFailure } from './config/website-startup.js';
async function main(){
 const prepared=prepareWebsiteStartup('worker',process.argv.slice(2));
 if(prepared.mode==='check'){process.stdout.write('Website Worker configuration accepted for verification only; admission HOLD. No database or service opened.\n');return;}
 if(prepared.mode==='verify'){
  const {verifyCanonicalWebsiteConnection,formatWebsiteVerification}=await import('./config/website-connection-verification.js');
  process.stdout.write(formatWebsiteVerification(await verifyCanonicalWebsiteConnection(prepared.config))+'\n');process.exitCode=1;return;
 }
 process.env.NODE_ENV='production';
 const {startWebsiteWorker}=await import('./worker-runtime.js');
 await startWebsiteWorker(prepared.env,prepared.config);
}
main().catch(error=>{process.stderr.write(websiteStartupFailure(error)+'\n');process.exitCode=1;});
