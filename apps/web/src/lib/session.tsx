import { createContext, useContext, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { grants, type Permission, type Role } from '@bessma/shared';
import { api, ApiError, get } from './api';
import { applyLocale } from './i18n';

export interface Me {
  id: string;
  fullName: string;
  phone: string;
  role: Role;
  locale: 'ar' | 'fr';
  permissions: Permission[];
  roles: { id: string; nameAr: string; nameFr: string }[];
  factories: { id: string; code: string; nameAr: string; nameFr: string }[];
}

interface SessionValue {
  me: Me | null;
  loading: boolean;
  refresh: () => Promise<unknown>;
  logout: () => Promise<void>;
  can: (p: Permission) => boolean;
}

const Ctx = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        const me = await get<Me>('/me');
        applyLocale(me.locale);
        return me;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 5 * 60_000,
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
  });
  const me = q.data ?? null;
  const value: SessionValue = {
    me,
    loading: q.isPending,
    refresh: () => q.refetch(),
    logout: async () => {
      await api('POST', '/auth/logout').catch(() => {});
      // Keep the 'me' query object (the provider is subscribed to it); drop every other cached response.
      qc.setQueryData(['me'], null);
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
    },
    can: (p) => !!me && (me.role === 'SUPER_ADMIN' || grants(me.permissions, p)),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside provider');
  return v;
}

/** "Caissier, Lecture seule" for admins/drivers with custom roles; the built-in role otherwise. */
export function roleLine(me: Me, t: (k: string) => string, lang: string) {
  if (me.role === 'SUPER_ADMIN' || me.roles.length === 0) return t(`roles.${me.role}`);
  return me.roles.map((r) => (lang === 'ar' ? r.nameAr : r.nameFr)).join(lang === 'ar' ? '، ' : ', ');
}
