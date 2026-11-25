import { readRuntimeEnv, runtimeFingerprint } from '../../../../config/central-config.mjs';

/** The managed Worker re-reads the same files and rejects a split startup. */
export function loadCentralEnv(allowFactorySync = false): Record<string, string | undefined> {
  // Parsing an enabled configuration is not authorization to contact Factory.
  // Only the independent Worker subsequently passes trusted enrollment gates.
  const env = readRuntimeEnv(undefined, undefined, {allowFactorySync});
  const parentFingerprint = process.env.CNC_MANAGED_CONFIG_FINGERPRINT;
  if (parentFingerprint && runtimeFingerprint(env) !== parentFingerprint) {
    throw new Error('Configuration changed during managed Worker startup; restart Backend');
  }
  return env;
}
