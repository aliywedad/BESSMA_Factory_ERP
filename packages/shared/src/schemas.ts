import { z } from 'zod';
import { LOCALES, ROLE_TARGETS, ROLES } from './roles';

export const phoneSchema = z
  .string()
  .trim()
  .transform((s) => s.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^\+?\d{8,15}$/));

/** Secret policy. Production: spec values. Development/test: 4 so seeded accounts can use 1234. */
export interface SecretPolicy {
  pinMin: number;
  passwordMin: number;
}
export const PROD_SECRET_POLICY: SecretPolicy = { pinMin: 6, passwordMin: 10 };
export const DEV_SECRET_POLICY: SecretPolicy = { pinMin: 4, passwordMin: 4 };

export function secretError(role: 'SUPER_ADMIN' | 'ADMIN' | 'DRIVER', secret: string, p: SecretPolicy): string | null {
  if (role === 'DRIVER') return /^\d+$/.test(secret) && secret.length >= p.pinMin && secret.length <= 12 ? null : 'pin';
  return secret.length >= p.passwordMin && secret.length <= 200 ? null : 'password';
}

export const loginSchema = z.object({
  phone: phoneSchema,
  secret: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const listQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  all: z.enum(['1', 'true']).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

export const userCreateSchema = z.object({
  fullName: z.string().trim().min(1).max(120),
  phone: phoneSchema,
  role: z.enum(ROLES),
  locale: z.enum(LOCALES).default('ar'),
  factoryIds: z.array(z.uuid()).default([]),
  roleIds: z.array(z.uuid()).default([]),
  secret: z.string().min(1).max(200),
});
export type UserCreateInput = z.infer<typeof userCreateSchema>;

// Explicit (no defaults): an omitted field must mean "unchanged", never "empty".
export const userUpdateSchema = z.object({
  fullName: z.string().trim().min(1).max(120).optional(),
  role: z.enum(ROLES).optional(),
  locale: z.enum(LOCALES).optional(),
  factoryIds: z.array(z.uuid()).optional(),
  roleIds: z.array(z.uuid()).optional(),
  version: z.number().int(),
});
export type UserUpdateInput = z.infer<typeof userUpdateSchema>;

export const roleSchema = z.object({
  nameAr: z.string().trim().min(1).max(80),
  nameFr: z.string().trim().min(1).max(80),
  appliesTo: z.enum(ROLE_TARGETS),
  permissions: z.array(z.string().max(40)).max(60),
});
export type RoleInput = z.infer<typeof roleSchema>;
export const roleUpdateSchema = roleSchema.omit({ appliesTo: true }).extend({ version: z.number().int() });

export const preferencesSchema = z.object({ locale: z.enum(LOCALES) });

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  range: { from: string | null; to: string | null; all: boolean } | null;
}

export interface ApiErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}
