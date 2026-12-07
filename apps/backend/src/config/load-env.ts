import { readRuntimeEnv, readWebsiteRuntimeEnv, runtimeFingerprint } from '../../../../config/central-config.mjs';

/** Local administration follows the central configuration. */
export function loadCentralEnv(): Record<string, string | undefined> {
  const env = readRuntimeEnv();
  const parentFingerprint = process.env.CNC_MANAGED_CONFIG_FINGERPRINT;
  if (parentFingerprint && runtimeFingerprint(env) !== parentFingerprint) {
    throw new Error('Configuration changed during managed Worker startup; restart Backend');
  }
  return env;
}

/** Strict canonical Website only. */
export function loadWebsiteRuntimeEnv():Record<string,string|undefined>{
  const env=readWebsiteRuntimeEnv();
  const fingerprint=process.env.CNC_MANAGED_CONFIG_FINGERPRINT;
  if(fingerprint&&runtimeFingerprint(env)!==fingerprint)throw Error('WEBSITE_CONFIG_CHANGED_DURING_STARTUP');
  return env;
}
