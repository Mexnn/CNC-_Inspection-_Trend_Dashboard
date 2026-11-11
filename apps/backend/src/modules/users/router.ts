import { Router, type Request, type Response, type NextFunction } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requireAdmin, requireSession, type SessionLookup } from '../auth/authorization.js';
import type { AccessConfig } from '../auth/security.js';
import { createUserSchema, newUserEmployeeId, updateUserSchema } from './validation.js';

export type UserDto = { user_id: string; employee_id: string; full_name: string; role: 'admin' | 'viewer'; is_active: boolean; last_login: string | null };
type CreateUser = z.infer<typeof createUserSchema>;
type UpdateUser = z.infer<typeof updateUserSchema>;
export interface UserStore {
  lookup: SessionLookup;
  list(query: { search?: string; role?: 'admin' | 'viewer'; is_active?: boolean; cursor?: string; limit: number }): Promise<UserDto[]>;
  get(id: string): Promise<UserDto | null>;
  create(actorId: string, data: CreateUser): Promise<UserDto>;
  update(actorId: string, id: string, data: UpdateUser): Promise<UserDto | null>;
}
export class UserConflict extends Error {
  constructor(public readonly code: 'EMPLOYEE_ID_DUPLICATE' | 'LAST_ACTIVE_ADMIN') { super(code); }
}
const idSchema = z.string().regex(/^[1-9][0-9]{0,18}$/).refine((value) => BigInt(value) <= 9223372036854775807n);
const listSchema = z.strictObject({ search: z.string().trim().max(150).optional(), role: z.enum(['admin', 'viewer']).optional(), is_active: z.enum(['true', 'false']).transform((v) => v === 'true').optional(), cursor: idSchema.optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });

export function usersRouter(config: AccessConfig, store: UserStore) {
  const router = Router();
  router.use((_request, response, next) => { response.set('Cache-Control', 'no-store'); next(); });
  router.use('/api/v1/admin/users', requireSession(config, store.lookup), requireAdmin);
  const mutationLimiter = rateLimit({ windowMs: 900_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false, handler: (_request, response) => { response.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }); } });
  router.use('/api/v1/admin/users', (request, response, next) => {
    if (request.method === 'GET' || request.method === 'HEAD') { next(); return; }
    mutationLimiter(request, response, next);
  });
  router.get('/api/v1/admin/users', async (request, response) => {
    const query = listSchema.safeParse(request.query);
    if (!query.success) { response.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Invalid request' } }); return; }
    const users = await store.list(query.data);
    response.json({ users, next_cursor: users.length === query.data.limit ? users.at(-1)?.user_id : null });
  });
  router.get('/api/v1/admin/users/:id', async (request, response) => {
    const id = idSchema.safeParse(request.params.id);
    if (!id.success) { response.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Invalid request' } }); return; }
    const user = await store.get(id.data);
    if (!user) { response.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } }); return; }
    response.json({ user });
  });
  router.post('/api/v1/admin/users', async (request, response, next) => {
    const data = createUserSchema.safeParse(request.body);
    if (!data.success) {
      if (request.body && typeof request.body === 'object' && 'employee_id' in request.body &&
        !newUserEmployeeId.safeParse(request.body.employee_id).success) {
        response.status(400).json({ error: {
          code: 'EMPLOYEE_ID_INVALID',
          message: 'Employee ID must contain 1 to 5 digits',
          message_th: 'รหัสพนักงานต้องเป็นตัวเลข 0–9 จำนวน 1–5 หลัก เช่น 00000 (รหัส 000000 ไม่อนุญาต)',
        } });
        return;
      }
      response.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Invalid request' } });
      return;
    }
    try { response.status(201).json({ user: await store.create(response.locals.user.userId as string, data.data) }); } catch (error) { next(error); }
  });
  router.patch('/api/v1/admin/users/:id', async (request, response, next) => {
    const id = idSchema.safeParse(request.params.id);
    const data = updateUserSchema.safeParse(request.body);
    if (!id.success || !data.success) { response.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Invalid request' } }); return; }
    try {
      const user = await store.update(response.locals.user.userId as string, id.data, data.data);
      if (!user) { response.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } }); return; }
      response.json({ user });
    } catch (error) { next(error); }
  });
  router.use((error: unknown, _request: Request, response: Response, next: NextFunction) => {
    if (!(error instanceof UserConflict)) { next(error); return; }
    response.status(409).json({ error: { code: error.code, message: error.code === 'LAST_ACTIVE_ADMIN' ? 'Last active admin' : 'Employee ID already exists' } });
  });
  return router;
}
