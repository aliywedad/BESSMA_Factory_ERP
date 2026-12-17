import { useQuery } from '@tanstack/react-query';
import type { Page, RoleTarget, SecretPolicy } from '@bessma/shared';
import { get, qs } from './api';

export interface RoleRow {
  id: string;
  nameAr: string;
  nameFr: string;
  appliesTo: RoleTarget;
  version: number;
  archived: boolean;
  permissions: string[];
  userCount: number;
}

/** Active roles for pickers (role lists are small; one page of 100). */
export function useActiveRoles(appliesTo?: RoleTarget, enabled = true) {
  return useQuery({
    queryKey: ['/roles', 'picker', appliesTo ?? 'all'],
    queryFn: () => get<Page<RoleRow>>(`/roles${qs({ appliesTo, limit: 100 })}`).then((p) => p.items),
    enabled,
    staleTime: 60_000,
  });
}

export function useSecretPolicy() {
  return useQuery({ queryKey: ['policy'], queryFn: () => get<SecretPolicy>('/auth/policy'), staleTime: Infinity });
}
