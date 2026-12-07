import { z } from 'zod';

// Keep the existing login/update contract for legacy IDs and Excel-imported accounts.
// Restrict *new manual account creation* only to 1–5 ASCII digits.
const employeeId = z.string().trim().min(1).max(100).regex(/^[0-9]+$/);
export const newUserEmployeeId = z.string().trim().regex(/^[0-9]{1,5}$/);
const fullName = z.string().trim().min(1).max(150);
const role = z.enum(['admin', 'viewer']);

export const createUserSchema = z.strictObject({ employee_id: newUserEmployeeId, full_name: fullName, role });
export const updateUserSchema = z.strictObject({ employee_id: employeeId.optional(), full_name: fullName.optional(), role: role.optional(), is_active: z.boolean().optional() }).refine((value) => Object.keys(value).length > 0);
export const loginSchema = z.strictObject({ employee_id: z.string().trim().min(1).max(100).regex(/^(?:admin|[0-9]+)$/), password: z.string().min(1).max(1024) });
