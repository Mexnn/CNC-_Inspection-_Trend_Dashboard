import { randomBytes, randomUUID } from 'node:crypto';
import { compare, hash } from 'bcrypt';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { AuthenticatedUser } from './authorization.js';
import { authenticatePassword } from './password.js';
import { createRefreshToken, hashRefreshToken } from './security.js';
import type { AuthStore } from './router.js';

function publicUser(user: { userId: bigint; username: string; displayName: string; role: string; isActive: boolean }): AuthenticatedUser | null {
  if (user.role !== 'admin' && user.role !== 'viewer') return null;
  return { userId: user.userId.toString(), employeeId: user.username, fullName: user.displayName, role: user.role, isActive: user.isActive };
}

function splitRefresh(token: string): { id: string; secret: string } | null {
  const match = /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/.exec(token);
  return match ? { id: match[1], secret: match[2] } : null;
}

export async function createAuthStore(db: PrismaClient): Promise<AuthStore> {
  const dummyHash = await hash(randomBytes(32).toString('base64url'), 12);
  return {
    lookup: async (userId, sessionId) => {
      if (!/^[1-9][0-9]{0,18}$/.test(userId) || !/^[0-9a-f-]{36}$/.test(sessionId)) return null;
      const session = await db.userSession.findFirst({ where: { sessionId, userId: BigInt(userId), revokedAt: null, expiresAt: { gt: new Date() }, user: { isActive: true } }, include: { user: true } });
      const user = session ? publicUser(session.user) : null;
      return user && session ? { ...user, sessionExpiresAt: session.expiresAt } : null;
    },
    login: async (employeeId, password) => {
      const user = await db.user.findUnique({ where: { username: employeeId } });
      if (!(await authenticatePassword(password, user, dummyHash, compare)) || !user) {
        await db.activityLog.create({ data: { action: 'LOGIN_FAILED' } });
        return null;
      }
      const sessionId = randomUUID();
      const secret = createRefreshToken();
      const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000);
      return db.$transaction(async (tx) => {
        const updated = await tx.user.updateMany({ where: { userId: user.userId, username: employeeId, passwordHash: user.passwordHash, isActive: true }, data: { lastLoginAt: new Date() } });
        if (updated.count !== 1) return null;
        const latest = await tx.user.findUniqueOrThrow({ where: { userId: user.userId } });
        const safe = publicUser(latest);
        if (!safe) return null;
        await tx.userSession.create({ data: { sessionId, userId: user.userId, refreshTokenHash: hashRefreshToken(secret), expiresAt } });
        await tx.activityLog.create({ data: { userId: user.userId, action: 'LOGIN_SUCCESS' } });
        return { user: safe, sessionId, refreshToken: `${sessionId}.${secret}`, expiresAt };
      });
    },
    refresh: async (token) => {
      const parsed = splitRefresh(token);
      if (!parsed) return null;
      return db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT session_id FROM public.user_sessions WHERE session_id = ${parsed.id}::uuid FOR UPDATE`;
        const current = await tx.userSession.findUnique({ where: { sessionId: parsed.id }, include: { user: true } });
        if (!current || current.revokedAt || current.expiresAt <= new Date() || !current.user.isActive) return null;
        if (current.refreshTokenHash !== hashRefreshToken(parsed.secret)) {
          await tx.userSession.update({ where: { sessionId: parsed.id }, data: { revokedAt: new Date() } });
          return null;
        }
        const user = publicUser(current.user);
        if (!user) return null;
        const next = createRefreshToken();
        await tx.userSession.update({ where: { sessionId: parsed.id }, data: { refreshTokenHash: hashRefreshToken(next) } });
        return { user, sessionId: parsed.id, refreshToken: `${parsed.id}.${next}`, expiresAt: current.expiresAt };
      });
    },
    logout: async (token, claims) => {
      const parsed = token ? splitRefresh(token) : null;
      const validClaims = claims && /^[1-9][0-9]{0,18}$/.test(claims.userId) && BigInt(claims.userId) <= 9223372036854775807n && /^[0-9a-f-]{36}$/.test(claims.sessionId) ? claims : null;
      if (!parsed && !validClaims) return;
      await db.$transaction(async (tx) => {
        const where = validClaims ? { sessionId: validClaims.sessionId, userId: BigInt(validClaims.userId), revokedAt: null } : { sessionId: parsed!.id, refreshTokenHash: hashRefreshToken(parsed!.secret), revokedAt: null };
        const session = await tx.userSession.findFirst({ where });
        if (!session) return;
        const result = await tx.userSession.updateMany({ where, data: { revokedAt: new Date() } });
        if (result.count) await tx.activityLog.create({ data: { userId: session.userId, action: 'LOGOUT' } });
      });
    },
  };
}
