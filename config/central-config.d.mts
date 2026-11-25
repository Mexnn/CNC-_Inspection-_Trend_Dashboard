type Environment = Record<string, string | undefined>;
export function parsePort(value: string | undefined, name: string): number;
export function readRuntimeEnv(filename?: string, overrides?: Environment, options?: {allowFactorySync?: boolean}): Environment;
export function runtimeFingerprint(env: Environment): string;
export function readNetworkConfig(filename?: string, overrides?: Environment): {
  webHost: string;
  apiHost: string;
  webPort: number;
  apiPort: number;
};
