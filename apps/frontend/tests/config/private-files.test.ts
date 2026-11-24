import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { browserFileRoots, isPrivateRequest } from '../../config/private-files.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const code = resolve(root, '../..').replaceAll('\\', '/');
const fsRoute = (path: string) => '/@fs/' + path;

describe('development private file access', () => {
  it('limits filesystem roots to frontend assets and dependencies', () => {
    expect(browserFileRoots(root)).not.toContain(resolve(root, '../..'));
    expect(browserFileRoots(root)).toContain(resolve(root, 'src'));
    expect(isPrivateRequest(fsRoute(code + '/.secrets/qa-canary.txt'), root)).toBe(true);
    expect(isPrivateRequest(fsRoute(code + '/arbitrary-config.qa'), root)).toBe(true);
  });
  it.each([
    '/.secrets/qa.txt', '/%2esecrets/qa.txt', '/.SECRETS/qa.txt',
    '/%252esecrets/qa.txt', '/src/../.secrets/qa.txt', '/src/%2e%2e/.secrets/qa.txt',
    '/src%5c..%5c.secrets%5cqa.txt', '/backup/qa.txt', '/credentials/qa.txt',
    '/security-state/qa.json', '/shared-login-password.txt', '/qa.phase00.json',
    '/qa.bak', '/qa.env', '/.secrets./qa.txt', '/qa.private', '/qa.credential', '/qa.secret', '/qa.password',
  ])('denies %s', (url) => expect(isPrivateRequest(url, root)).toBe(true));
  it.each(['/', '/index.html', '/src/main.tsx', '/@vite/client', '/api/v1/auth/csrf'])(
    'allows normal route %s', (url) => expect(isPrivateRequest(url, root)).toBe(false),
  );
});
