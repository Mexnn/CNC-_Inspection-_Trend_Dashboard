import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

const privateDirectory = /^(?:\.git|\.?secrets?|\.?private|\.?credentials?|\.?backups?|\.?security[-_]state)$/i;
const privateFile = /^(?:\.env(?:\..*)?|.*\.phase00\..*|.*\.(?:env|bak|backup|dump|sql|pem|crt|key|p12|pfx|private|secret|credential|password)|(?:.*[-_])?(?:passwords?|credentials?|secrets?)(?:[-_].*)?\.(?:txt|json|ini|ya?ml|csv|conf|bin))$/i;

export const privateFileDeny = [
  '.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.secrets/**',
  '**/{secrets,private,.private,credentials,backups,backup,security-state}/**',
  '**/*.phase00.*', '**/*.{env,bak,backup,dump,sql,key,p12,pfx,private,secret,credential,password}',
];

function contained(root: string, file: string): boolean {
  const rel = relative(root, file);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
}

function privateName(file: string): boolean {
  return file.split(/[\\/]/).some((part) =>
    privateDirectory.test(part) || privateFile.test(part));
}

export function browserFileRoots(root: string): string[] {
  return ['src', 'public', 'index.html', 'node_modules', '../../node_modules']
    .map((name) => resolve(root, name));
}

export function isPrivateRequest(rawUrl: string, root: string): boolean {
  try {
    const path = decodeURIComponent(rawUrl.split(/[?#]/, 1)[0] ?? '');
    if (!path.startsWith('/') || path.startsWith('//') || /[%\\]/.test(path)) return true;
    if (Array.from(path).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return true;
    const parts = path.split('/');
    if (parts.some((part) => part === '.' || part === '..' || /[. ]$/.test(part))) return true;
    if (privateName(path)) return true;
    const fsRoute = path.startsWith('/@fs/');
    const fsPath = path.slice(5).replace(/^\/(?=[A-Za-z]:\/)/, '');
    if (fsRoute && (!isAbsolute(fsPath) || /:/.test(fsPath.replace(/^[A-Za-z]:/, '')))) return true;
    if (!fsRoute && path.includes(':')) return true;
    const allowed = browserFileRoots(root);
    const candidates = fsRoute ? [resolve(fsPath)] : [resolve(root, '.' + path), join(root, 'public', path)];
    for (const file of candidates) {
      if (fsRoute && !allowed.some((dir) => contained(dir, file))) return true;
      if (!existsSync(file) || file === resolve(root)) continue;
      const real = realpathSync.native(file);
      if (privateName(real) || !allowed.some((dir) =>
        existsSync(dir) && contained(realpathSync.native(dir), real))) return true;
    }
    return false;
  } catch {
    return true;
  }
}
