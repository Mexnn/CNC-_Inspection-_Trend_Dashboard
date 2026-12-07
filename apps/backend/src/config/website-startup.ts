// Normal Website CLI policy. Never dispatch to a fixture or development runtime.
import { loadWebsiteRuntimeEnv } from './load-env.js';
import { validateWebsiteConnectionConfig } from './config.js';

const reasons:Record<string,string>={
 WEBSITE_CONNECTION_TRANSPORT_REFUSED:'Unsupported or insecure Website transport; use literal loopback or explicit DNS verify-full TLS',
 WEBSITE_CONNECTION_OVERRIDE_REFUSED:'Conflicting ambient PostgreSQL or TLS settings',
 WEBSITE_VERIFICATION_IDENTITY_MISMATCH:'Observed target identity differs from canonical configuration or is incomplete',
 WEBSITE_VERIFICATION_ROLE_MISMATCH:'Observed session/current role differs or role evidence is incomplete',
 WEBSITE_VERIFICATION_SCHEMA_UNKNOWN:'Six system tables could not be verified in one schema',
 WEBSITE_VERIFICATION_CONNECTION_OR_METADATA_FAILED:'Connection or bounded metadata verification failed',
 WEBSITE_VERIFICATION_ROLLBACK_UNKNOWN:'Verification rollback not confirmed',
 WEBSITE_VERIFICATION_CLOSE_UNKNOWN:'Verification connection close not confirmed',
 WEBSITE_PROFILE_REFUSED:'Development/test profiles are not allowed',
 WEBSITE_ADMIN_EXCEPTION_REFUSED:'The former local-admin exception is not allowed',
 WEBSITE_RUNTIME_DATABASE_REFUSED:'Database or session identity does not match the approved Website configuration',
 WEBSITE_CONFIG_PATH_REFUSED:'Alternate environment files are not allowed',
 WEBSITE_CONFIG_FILE_INVALID:'The canonical configuration is missing, unreadable, redirected or invalid',
 WEBSITE_MANAGED_CONFIG_REQUIRED:'Managed Website settings and private enrollment are required; legacy fallback is disabled',
 WEBSITE_PRIVATE_STATE_INVALID:'Protected enrollment is missing or invalid',
 WEBSITE_TARGET_ENROLLMENT_MISMATCH:'Website target differs from approved enrollment',
 WEBSITE_CONFIG_OVERRIDE_CONFLICT:'Conflicting protected configuration override',
 WEBSITE_SYNC_MUST_REMAIN_OFF:'Factory Sync must remain disabled',
 WEBSITE_CONFIG_INVALID:'Invalid Website configuration or HTTP policy',
 WEBSITE_IDENTITY_REFERENCE_REQUIRED:'Approved database owner and marker are required',
 WEBSITE_PRIVATE_LISTENER_REQUIRED:'The Backend listener must be private',
 WEBSITE_CONFIG_CHANGED_DURING_STARTUP:'Configuration changed after Backend startup',
 WEBSITE_START_OPTION_REFUSED:'Unsupported runtime option; development and fixture flags are not allowed',
};
export function websiteStartupFailure(error:unknown){
 const code=error instanceof Error&&Object.hasOwn(reasons,error.message)?error.message:'WEBSITE_STARTUP_FAILED';
 return 'Website startup refused ['+code+']: '+(reasons[code]??'Check the approved runtime prerequisites')+'. Check canonical Code/.env and protected enrollment; no fallback.';
}
export function prepareWebsiteStartup(lane:'backend'|'worker',args:readonly string[]){
 const diagnostics=['--check-config','--verify-website'];
 const runtime=lane==='backend'?['--built-web','--enable-sync-management']:[];
 const diagnostic=args.some(arg=>diagnostics.includes(arg));
 if(new Set(args).size!==args.length||(diagnostic ? args.length!==1 : args.some(arg=>!runtime.includes(arg))))
  throw Error('WEBSITE_START_OPTION_REFUSED');
 const env=loadWebsiteRuntimeEnv();
 const config=validateWebsiteConnectionConfig(env);
 if(args.includes('--check-config'))return {mode:'check' as const,env,config};
 if(args.includes('--verify-website'))return {mode:'verify' as const,env,config};
 return {mode:'run' as const,env,config,builtWeb:lane==='backend'&&args.includes('--built-web'),
  syncManagementEnabled:lane==='backend'&&args.includes('--enable-sync-management')};
}
