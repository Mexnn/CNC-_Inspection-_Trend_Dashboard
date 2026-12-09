import { readWebsiteRuntimeEnv, runtimeFingerprint } from '../../../../config/managed-config.mjs';

/** Strict canonical Website only. */
export function loadWebsiteRuntimeEnv():Record<string,string|undefined>{
  const env=readWebsiteRuntimeEnv();
  const fingerprint=process.env.CNC_MANAGED_CONFIG_FINGERPRINT;
  if(fingerprint&&runtimeFingerprint(env)!==fingerprint)throw Error('WEBSITE_CONFIG_CHANGED_DURING_STARTUP');
  return env;
}
