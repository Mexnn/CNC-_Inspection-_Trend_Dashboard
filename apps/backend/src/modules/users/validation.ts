import { z } from 'zod';

const employeeId = z.string().trim().min(1).max(100).regex(/^[0-9]+$/);
const fullName = z.string().trim().min(1).max(150);
const role = z.enum(['admin', 'viewer']);

export const createUserSchema = z.strictObject({ employee_id: employeeId, full_name: fullName, role });
export const updateUserSchema = z.strictObject({ employee_id: employeeId.optional(), full_name: fullName.optional(), role: role.optional(), is_active: z.boolean().optional() }).refine((value) => Object.keys(value).length > 0);
export const loginSchema = z.strictObject({ employee_id: employeeId, password: z.string().min(1).max(1024) });
