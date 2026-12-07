type Environment = Record<string, string | undefined>;
export function projectWebsiteEnvFile(overrides?: Environment): string;
export function readWebsiteRuntimeEnv(overrides?: Environment): Environment;
export function parsePort(value: string | undefined, name: string): number;
export function readRuntimeEnv(filename?: string, overrides?: Environment): Environment;
export function runtimeFingerprint(env: Environment): string;
export function readNetworkConfig(filename?: string, overrides?: Environment): {
  webHost: string;
  apiHost: string;
  webPort: number;
  apiPort: number;
};
