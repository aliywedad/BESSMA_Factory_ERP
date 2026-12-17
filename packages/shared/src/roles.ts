/** Built-in roles. Everything else is configured through custom roles. */
export const ROLES = ['SUPER_ADMIN', 'ADMIN', 'DRIVER'] as const;
export type Role = (typeof ROLES)[number];

/** Custom roles apply to one kind of account: back-office admins or drivers. */
export const ROLE_TARGETS = ['ADMIN', 'DRIVER'] as const;
export type RoleTarget = (typeof ROLE_TARGETS)[number];

/** Back-office modules. Each has `<module>.view` and `<module>.manage`; manage implies view. */
export const MODULES = ['users', 'audit', 'purchasing', 'stock', 'production', 'dispatch', 'sales', 'finance', 'reports'] as const;
export type Module = (typeof MODULES)[number];

/** Read-only modules have no `.manage` permission. */
const VIEW_ONLY: readonly Module[] = ['audit', 'reports'];

export const ADMIN_PERMISSIONS = [
  ...MODULES.flatMap((m) => (VIEW_ONLY.includes(m) ? [`${m}.view`] : [`${m}.view`, `${m}.manage`])),
  'cost.view',
  'approvals',
  'price_override',
  'settings.manage',
  'roles.manage',
] as const as readonly string[];

/** Drivers never get back-office or cost permissions (spec §9). */
export const DRIVER_PERMISSIONS = ['credit_sale', 'price_override', 'expense_submit'] as const as readonly string[];

export const PERMISSIONS = [...new Set([...ADMIN_PERMISSIONS, ...DRIVER_PERMISSIONS])];
export type Permission = string;

export function permissionsFor(target: RoleTarget): readonly string[] {
  return target === 'ADMIN' ? ADMIN_PERMISSIONS : DRIVER_PERMISSIONS;
}

/** True if `held` grants `p` (x.manage implies x.view). */
export function grants(held: Iterable<string>, p: string): boolean {
  const set = held instanceof Set ? held : new Set(held);
  if (set.has(p)) return true;
  if (p.endsWith('.view')) return set.has(p.replace(/\.view$/, '.manage'));
  return false;
}

/** Grouped for the role editor: one row per module with view/manage, then the extras. */
export const PERMISSION_GROUPS: { key: string; view?: string; manage?: string }[] = [
  ...MODULES.map((m) => ({ key: m, view: `${m}.view`, manage: VIEW_ONLY.includes(m) ? undefined : `${m}.manage` })),
];
export const ADMIN_EXTRA_PERMISSIONS = ['cost.view', 'approvals', 'price_override', 'settings.manage', 'roles.manage'];

export const LOCALES = ['ar', 'fr'] as const;
export type Locale = (typeof LOCALES)[number];
export const RTL_LOCALES: readonly Locale[] = ['ar'];
