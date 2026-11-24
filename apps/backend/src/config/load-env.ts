import { readRuntimeEnv, runtimeFingerprint } from '../../../../config/central-config.mjs';

/** The managed Worker re-reads the same files and rejects a split startup. */
export function loadCentralEnv(): Record<string, string | undefined> {
  const env = readRuntimeEnv();
  const parentFingerprint = process.env.CNC_MANAGED_CONFIG_FINGERPRINT;
  if (parentFingerprint && runtimeFingerprint(env) !== parentFingerprint) {
    throw new Error('Configuration changed during managed Worker startup; restart Backend');
  }
  return env;
}
