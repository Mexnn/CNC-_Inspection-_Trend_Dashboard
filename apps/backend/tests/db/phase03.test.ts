import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import { compare, hash } from 'bcrypt';
import { createApp } from '../../src/app.js';
import { authRouter } from '../../src/modules/auth/router.js';
import { verifyAccessToken } from '../../src/modules/auth/security.js';
import { createAuthStore } from '../../src/modules/auth/store.js';
import { usersRouter } from '../../src/modules/users/router.js';
import { createUserStore } from '../../src/modules/users/store.js';
import { loadQaDatabase } from '../support/qa-database.js';

it('verifies auth and user protections against an isolated test database', async () => {
 try {
  const { db, config } = await loadQaDatabase();
  try {
  const password = readFileSync(config.passwordFile, 'utf8');
  assert.ok(password.length > 0 && Buffer.byteLength(password, 'utf8') <= 72);
  if (await db.user.count() !== 0) throw new Error('Test database must contain no users');
  for (const [username, role] of [['009100', 'admin'], ['009101', 'admin'], ['009102', 'viewer']] as const) {
    await db.user.create({ data: { username, role, displayName: `Synthetic ${role}`, passwordHash: await hash(password, 12) } });
  }
  const auth = await createAuthStore(db);
  const server = createApp([authRouter(config, auth), usersRouter(config, createUserStore(db, auth.lookup, password))]).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  type Jar = Map<string, string>;
  const send = async (jar: Jar, path: string, method = 'GET', data?: object, csrfToken?: string) => {
    const headers: Record<string, string> = { origin: config.origin, cookie: [...jar].map(([key, value]) => `${key}=${value}`).join('; ') };
    if (data) headers['content-type'] = 'application/json';
    if (csrfToken) headers['x-csrf-token'] = csrfToken;
    const response = await fetch(base + path, { method, headers, ...(data ? { body: JSON.stringify(data) } : {}) });
    for (const cookie of response.headers.getSetCookie()) {
      const first = cookie.split(';')[0];
      const split = first.indexOf('=');
      const name = first.slice(0, split), value = first.slice(split + 1);
      if (value) jar.set(name, value); else jar.delete(name);
    }
    return response;
  };
  const csrf = async (jar: Jar) => (await (await send(jar, '/api/v1/auth/csrf')).json() as { csrfToken: string }).csrfToken;
  const login = async (jar: Jar, employee_id: string) => send(jar, '/api/v1/auth/login', 'POST', { employee_id, password }, await csrf(jar));
  try {
    const admin: Jar = new Map();
    const secondAdmin: Jar = new Map();
    const viewer: Jar = new Map();
    assert.equal((await send(admin, '/api/v1/auth/login', 'POST', { employee_id: '009100', password })).status, 403);
    assert.equal((await send(admin, '/api/v1/auth/login', 'POST', { employee_id: '009100', password: 'wrong-test-password' }, await csrf(admin))).status, 401);
    assert.equal((await login(admin, '009100')).status, 200);
    assert.equal((await login(secondAdmin, '009101')).status, 200);
    assert.equal((await login(viewer, '009102')).status, 200);
    const me = await send(viewer, '/api/v1/auth/me');
    assert.equal(me.status, 200);
    assert.equal((await me.json() as { user: { employee_id: string } }).user.employee_id, '009102');
    assert.equal((await send(viewer, '/api/v1/admin/users')).status, 403);
    const listing = await send(admin, '/api/v1/admin/users');
    assert.equal(listing.status, 200);
    const users = (await listing.json() as { users: { user_id: string; employee_id: string }[] }).users;
    const adminId = users.find((user) => user.employee_id === '009100')?.user_id;
    const secondAdminId = users.find((user) => user.employee_id === '009101')?.user_id;
    const viewerId = users.find((user) => user.employee_id === '009102')?.user_id;
    assert.ok(adminId && secondAdminId && viewerId);
    const token = await csrf(admin);
    const createdResponse = await send(admin, '/api/v1/admin/users', 'POST', { employee_id: '09104', full_name: 'Created Synthetic Viewer', role: 'viewer' }, token);
    assert.equal(createdResponse.status, 201);
    const created = (await createdResponse.json() as { user: { user_id: string; employee_id: string; role: string; is_active: boolean } }).user;
    assert.ok(typeof created.user_id === 'string' && created.employee_id === '09104' && created.role === 'viewer' && created.is_active);
    assert.ok(!('password_hash' in created) && !('passwordHash' in created));
    assert.equal((await send(admin, `/api/v1/admin/users/${created.user_id}`)).status, 200);
    const saved = await db.user.findUniqueOrThrow({ where: { userId: BigInt(created.user_id) }, select: { passwordHash: true } });
    assert.ok(await compare(password, saved.passwordHash));
    const createdViewer: Jar = new Map();
    assert.equal((await login(createdViewer, '09104')).status, 200);
    const createdAccess = new Map(createdViewer);
    assert.equal((await send(createdViewer, '/api/v1/auth/logout', 'POST', {}, await csrf(createdViewer))).status, 204);
    assert.equal((await send(createdAccess, '/api/v1/auth/me')).status, 401);
    const legacyInvalidCreate = await send(admin, '/api/v1/admin/users', 'POST', { employee_id: '009102', full_name: 'Invalid six-digit new ID', role: 'viewer' }, token);
    assert.equal(legacyInvalidCreate.status, 400);
    assert.equal((await legacyInvalidCreate.json() as {error:{code:string}}).error.code, 'EMPLOYEE_ID_INVALID');
    assert.equal((await send(admin, '/api/v1/admin/users', 'POST', { employee_id: '09104', full_name: 'Duplicate', role: 'viewer' }, token)).status, 409);
    assert.equal((await send(admin, `/api/v1/admin/users/${viewerId}`, 'PATCH', { full_name: 'Updated Synthetic Viewer' }, token)).status, 200);
    assert.equal((await send(viewer, '/api/v1/auth/me')).status, 200);
    assert.equal((await send(admin, `/api/v1/admin/users/${viewerId}`, 'PATCH', { employee_id: '009103' }, token)).status, 200);
    assert.equal((await send(viewer, '/api/v1/auth/me')).status, 401);
    assert.equal((await login(viewer, '009103')).status, 200);
    assert.equal((await send(admin, `/api/v1/admin/users/${viewerId}`, 'PATCH', { is_active: false }, token)).status, 200);
    assert.equal((await send(viewer, '/api/v1/auth/me')).status, 401);
    assert.equal((await login(viewer, '009103')).status, 401);
    assert.equal((await send(admin, '/api/v1/admin/users', 'POST', { employee_id: '09104', full_name: 'Duplicate', role: 'viewer' }, token)).status, 409);
    const reactivated = await send(admin, `/api/v1/admin/users/${viewerId}`, 'PATCH', { is_active: true }, token);
    assert.equal(reactivated.status, 200);
    assert.equal((await reactivated.json() as { user: { role: string } }).user.role, 'viewer');
    assert.equal((await login(viewer, '009103')).status, 200);
    assert.equal((await send(admin, `/api/v1/admin/users/${viewerId}`, 'PATCH', { role: 'admin' }, token)).status, 200);
    assert.equal((await send(viewer, '/api/v1/auth/me')).status, 401);
    assert.equal((await login(viewer, '009103')).status, 200);
    assert.equal((await send(viewer, '/api/v1/admin/users')).status, 200);
    assert.equal((await send(admin, `/api/v1/admin/users/${viewerId}`, 'PATCH', { role: 'viewer' }, token)).status, 200);
    assert.equal((await send(viewer, '/api/v1/auth/me')).status, 401);
    assert.equal((await login(viewer, '009103')).status, 200);
    assert.equal((await send(viewer, '/api/v1/admin/users')).status, 403);
    const oldRefresh = admin.get('refresh_token');
    assert.ok(oldRefresh);
    const adminClaims = verifyAccessToken(admin.get('access_token') ?? '', config);
    assert.ok(adminClaims);
    const sessionBefore = await db.userSession.findUniqueOrThrow({ where: { sessionId: adminClaims.sessionId }, select: { createdAt: true, expiresAt: true } });
    assert.ok(Math.abs(sessionBefore.expiresAt.getTime() - sessionBefore.createdAt.getTime() - 28_800_000) < 2000);
    const oldAccessJar = new Map(admin);
    assert.equal((await send(admin, '/api/v1/auth/refresh', 'POST', {}, await csrf(admin))).status, 200);
    const sessionAfter = await db.userSession.findUniqueOrThrow({ where: { sessionId: adminClaims.sessionId }, select: { expiresAt: true } });
    assert.ok(sessionBefore.expiresAt.getTime() === sessionAfter.expiresAt.getTime());
    assert.equal((await send(oldAccessJar, '/api/v1/auth/me')).status, 200);
    const refreshedAccessJar = new Map(admin);
    const replayCsrf = await csrf(admin);
    admin.set('refresh_token', oldRefresh);
    assert.equal((await send(admin, '/api/v1/auth/refresh', 'POST', {}, replayCsrf)).status, 401);
    assert.equal((await send(refreshedAccessJar, '/api/v1/auth/me')).status, 401);
    const claims = verifyAccessToken(viewer.get('access_token') ?? '', config);
    assert.ok(claims);
    await db.userSession.update({ where: { sessionId: claims.sessionId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await send(viewer, '/api/v1/auth/me')).status, 401);
    assert.equal((await send(viewer, '/api/v1/auth/refresh', 'POST', {}, await csrf(viewer))).status, 401);
    assert.equal((await login(admin, '009100')).status, 200);
    const [csrfA, csrfB] = await Promise.all([csrf(admin), csrf(secondAdmin)]);
    const [resultA, resultB] = await Promise.all([
      send(admin, `/api/v1/admin/users/${adminId}`, 'PATCH', { is_active: false }, csrfA),
      send(secondAdmin, `/api/v1/admin/users/${secondAdminId}`, 'PATCH', { is_active: false }, csrfB),
    ]);
    assert.deepEqual([resultA.status, resultB.status].sort(), [200, 409]);
    const stillActive = resultA.status === 409 ? admin : secondAdmin;
    const remainingId = resultA.status === 409 ? adminId : secondAdminId;
    const rejected = await send(stillActive, `/api/v1/admin/users/${remainingId}`, 'PATCH', { role: 'viewer' }, await csrf(stillActive));
    assert.equal(rejected.status, 409);
    assert.equal((await rejected.json() as { error: { code: string } }).error.code, 'LAST_ACTIVE_ADMIN');
    const disabledAdminId = resultA.status === 200 ? adminId : secondAdminId;
    assert.equal((await send(stillActive, `/api/v1/admin/users/${disabledAdminId}`, 'PATCH', { is_active: true }, await csrf(stillActive))).status, 200);
    const loggedOutAccess = new Map(stillActive);
    assert.equal((await send(stillActive, '/api/v1/auth/logout', 'POST', {}, await csrf(stillActive))).status, 204);
    assert.equal((await send(loggedOutAccess, '/api/v1/auth/me')).status, 401);
    const actions = await db.activityLog.findMany({ select: { action: true, details: true } });
    for (const action of ['LOGIN_SUCCESS', 'LOGIN_FAILED', 'LOGOUT', 'USER_CREATED', 'USER_UPDATED', 'USER_ROLE_CHANGED', 'USER_ACTIVATED', 'USER_DEACTIVATED']) assert.ok(actions.some((item) => item.action === action));
    assert.ok(!JSON.stringify(actions).includes(password));
  } finally {
    await new Promise<void>((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()));
  }
  } finally { await db.$disconnect(); }
 } catch (error) {
   if (error instanceof assert.AssertionError) throw error;
   // Do not include database errors: they can contain credentials or query values.
   // eslint-disable-next-line preserve-caught-error
   throw new Error('Isolated database test failed; review test setup without exposing secrets.');
 }
});
