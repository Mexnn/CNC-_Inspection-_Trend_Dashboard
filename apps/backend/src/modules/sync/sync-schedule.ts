import {parseEnv} from 'node:util';
import {readCanonicalDatabaseEnv} from '../../../../../config/database-config.mjs';

const intervalKey='FACTORY_SYNC_INTERVAL_MS';
export const latestSyncIntervalMs=900_000;

export function readLatestSyncInterval(text=readCanonicalDatabaseEnv()){
  const declarations=[...text.matchAll(/^[ \t]*(?:export[ \t]+)?(FACTORY_SYNC_INTERVAL_MS)[ \t]*=/gim)];
  const value=parseEnv(text)[intervalKey];
  if(declarations.length===0&&value===undefined)return latestSyncIntervalMs;
  if(declarations.length!==1||declarations[0][1]!==intervalKey||value!==String(latestSyncIntervalMs))
    throw Error('SYNC_INTERVAL_INVALID');
  return latestSyncIntervalMs;
}
