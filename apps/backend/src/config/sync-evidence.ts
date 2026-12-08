import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { verifyFullSyncInventory } from './historical-backfill-readiness.js';
import { buildCentralStationPlan } from './central-station-schema.js';
import { compileWebsiteSyncPlan } from './website-sync-contract.js';

const codeRoot = realpathSync.native(fileURLToPath(new URL('../../../../', import.meta.url)));
const hubRoot = resolve(codeRoot, '..', 'Project_Hub');
const roles = ['factory-latest', 'central-schema', 'factory-inventory', 'discovery-verification',
  'check-sheet-mapping', 'latest-columns'] as const;
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const targetName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/);
const manifestSchema = z.strictObject({
  version: z.union([z.literal(1),z.literal(2)]),
  target: targetName,
  entries: z.array(z.strictObject({ role: z.enum(roles), sha256: digest })).min(roles.length-1).max(roles.length),
});

type Enrollment = { directory?: string; manifestSha256?: string; target?: string };
type EvidencePins = { factory?: string; inventory?: string; mapping: string; columns: string };
const approvedPins: EvidencePins = {
  mapping: 'e66c0fc6694f28bc4bc115482f1f0d0aea2d380d6ae04ce9ccdccdc321c8fbe1',
  columns: '6ca99735ceb6e05605886c5e1b9997615bb7a102f6d7a637f1441fd7a8099c24',
};
const comparable = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
function inside(parent: string, path: string) {
  const delta = relative(comparable(parent), comparable(path));
  return delta === '' || (delta !== '..' && !delta.startsWith('..' + sep) && !isAbsolute(delta));
}

function requireEvidence(condition: unknown, code: string): asserts condition {
  if (!condition) throw Error('WEBSITE_SYNC_EVIDENCE_' + code);
}

function canonicalPath(path: string) {
  try { return comparable(realpathSync.native(path)) === comparable(path); }
  catch { return false; }
}

function readEvidenceFile(path: string, limit: number) {
  let fd: number | undefined;
  try {
    const before = lstatSync(path);
    requireEvidence(before.isFile() && before.size <= limit && canonicalPath(path), 'FILE_REFUSED');
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const opened = fstatSync(fd);
    requireEvidence(opened.isFile() && opened.dev === before.dev && opened.ino === before.ino &&
      opened.size === before.size, 'FILE_REFUSED');
    const bytes = Buffer.alloc(opened.size + 1);
    let read = 0;
    while (read < bytes.length) {
      const count = readSync(fd, bytes, read, bytes.length - read, read);
      if (count === 0) break;
      read += count;
    }
    requireEvidence(read === opened.size, 'FILE_REFUSED');
    return bytes.subarray(0, read);
  } catch {
    throw Error('WEBSITE_SYNC_EVIDENCE_FILE_REFUSED');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function readSyncEvidence(enrollment: Enrollment, pins: EvidencePins) {
  const { directory, manifestSha256, target } = enrollment;
  requireEvidence(directory && isAbsolute(directory) && digest.safeParse(manifestSha256).success &&
    targetName.safeParse(target).success, 'CONFIG_REQUIRED');
  const root = resolve(directory);
  requireEvidence(!inside(codeRoot, root) && !inside(hubRoot, root) && canonicalPath(root), 'DIRECTORY_REFUSED');

  const manifest = readEvidenceFile(join(root, 'manifest.json'), 16 * 1024);
  requireEvidence(sha256(manifest) === manifestSha256, 'MANIFEST_DIGEST');
  let json: unknown;
  try { json = JSON.parse(manifest.toString('utf8')); }
  catch { throw Error('WEBSITE_SYNC_EVIDENCE_MANIFEST_INVALID'); }
  const parsed = manifestSchema.safeParse(json);
  requireEvidence(parsed.success && parsed.data.target === target, 'MANIFEST_INVALID');
  const entries = new Map(parsed.data.entries.map(({ role, sha256 }) => [role, sha256]));
  const manifestRoles=parsed.data.version===1?roles:roles.filter(role=>role!=='central-schema');
  requireEvidence(entries.size===parsed.data.entries.length&&entries.size===manifestRoles.length&&
    manifestRoles.every(role=>entries.has(role)), 'MANIFEST_INVALID');

  const artifacts = new Map(manifestRoles.filter(role=>role!=='central-schema').map(role => {
    const bytes = readEvidenceFile(join(root, role + '.json'), 8 * 1024 * 1024);
    requireEvidence(sha256(bytes) === entries.get(role), 'ARTIFACT_DIGEST');
    return [role, bytes];
  }));
  const bytes = (role: typeof roles[number]) => artifacts.get(role)!;
  const factory = bytes('factory-latest');
  const history = verifyFullSyncInventory(bytes('factory-inventory'), bytes('discovery-verification'), pins.inventory);
  const mapping = bytes('check-sheet-mapping'), columns = bytes('latest-columns');
  requireEvidence(sha256(mapping) === pins.mapping && sha256(columns) === pins.columns, 'MAPPING_DRIFT');
  const plans = compileWebsiteSyncPlan(factory, mapping, columns, pins.factory);
  return { factory, history, plans };
}

function environmentEnrollment() {
  return {
    directory: process.env.CNC_SYNC_EVIDENCE_DIR,
    manifestSha256: process.env.CNC_SYNC_EVIDENCE_MANIFEST_SHA256,
    target: process.env.CNC_SYNC_EVIDENCE_TARGET,
  };
}

export function compileDirectSyncEvidence(enrollment: Enrollment,pins:EvidencePins=approvedPins){
  const {factory,history,plans}=readSyncEvidence(enrollment,pins);
  return {source:buildCentralStationPlan(factory,pins.factory),history,plans};
}

export function loadDirectSyncEvidence(){
  return compileDirectSyncEvidence(environmentEnrollment());
}
