import { hash } from 'bcrypt';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type { SessionLookup } from '../auth/authorization.js';
import { UserConflict, type UserDto, type UserStore } from './router.js';

const safeSelect = { userId: true, username: true, displayName: true, role: true, isActive: true, lastLoginAt: true } as const;
type SafeUser = { userId: bigint; username: string; displayName: string; role: string; isActive: boolean; lastLoginAt: Date | null };

function dto(user: SafeUser): UserDto {
  if (user.role !== 'admin' && user.role !== 'viewer') throw new Error('Unsupported database role');
  return { user_id: user.userId.toString(), employee_id: user.username, full_name: user.displayName, role: user.role, is_active: user.isActive, last_login: user.lastLoginAt?.toISOString() ?? null };
}

function rethrow(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new UserConflict('EMPLOYEE_ID_DUPLICATE');
  throw error;
}

export function createUserStore(db: PrismaClient, lookup: SessionLookup, sharedPassword: string): UserStore {
  return {
    lookup,
    list: async ({ search, role, is_active, cursor, limit }) => {
      const users = await db.user.findMany({ where: { ...(search ? { OR: [{ username: { contains: search } }, { displayName: { contains: search, mode: 'insensitive' } }] } : {}), ...(role ? { role } : {}), ...(is_active === undefined ? {} : { isActive: is_active }), ...(cursor ? { userId: { gt: BigInt(cursor) } } : {}) }, select: safeSelect, orderBy: { userId: 'asc' }, take: limit });
      return users.map(dto);
    },
    get: async (id) => {
      const user = await db.user.findUnique({ where: { userId: BigInt(id) }, select: safeSelect });
      return user ? dto(user) : null;
    },
    create: async (actorId, data) => {
      const passwordHash = await hash(sharedPassword, 12);
      try {
        return await db.$transaction(async (tx) => {
          const user = await tx.user.create({ data: { username: data.employee_id, displayName: data.full_name, role: data.role, passwordHash }, select: safeSelect });
          await tx.activityLog.create({ data: { userId: BigInt(actorId), action: 'USER_CREATED', targetTable: 'users', targetId: user.userId.toString() } });
          return dto(user);
        });
      } catch (error) { return rethrow(error); }
    },
    update: async (actorId, id, data) => {
      try {
        return await db.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(833109401)`;
          const existing = await tx.user.findUnique({ where: { userId: BigInt(id) }, select: safeSelect });
          if (!existing) return null;
          const removesActiveAdmin = existing.role === 'admin' && existing.isActive && (data.role === 'viewer' || data.is_active === false);
          if (removesActiveAdmin && await tx.user.count({ where: { role: 'admin', isActive: true } }) <= 1) throw new UserConflict('LAST_ACTIVE_ADMIN');
          const changedId = data.employee_id !== undefined && data.employee_id !== existing.username;
          const changedRole = data.role !== undefined && data.role !== existing.role;
          const disabled = data.is_active === false && existing.isActive;
          const user = await tx.user.update({ where: { userId: existing.userId }, data: { username: data.employee_id, displayName: data.full_name, role: data.role, isActive: data.is_active, updatedAt: new Date() }, select: safeSelect });
          if (changedId || changedRole || disabled) await tx.userSession.updateMany({ where: { userId: existing.userId, revokedAt: null }, data: { revokedAt: new Date() } });
          const actions = ['USER_UPDATED', ...(changedRole ? ['USER_ROLE_CHANGED'] : []), ...(data.is_active === true && !existing.isActive ? ['USER_ACTIVATED'] : []), ...(disabled ? ['USER_DEACTIVATED'] : [])];
          for (const action of actions) await tx.activityLog.create({ data: { userId: BigInt(actorId), action, targetTable: 'users', targetId: id } });
          return dto(user);
        });
      } catch (error) { return rethrow(error); }
    },
  };
}
