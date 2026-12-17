import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useSession } from './session';

interface Scope {
  factoryId: string | 'all';
  setFactoryId: (id: string | 'all') => void;
}
const Ctx = createContext<Scope>({ factoryId: 'all', setFactoryId: () => {} });

export function FactoryScopeProvider({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const [factoryId, setFactoryId] = useState<string>(() => localStorage.getItem('factory') ?? 'all');
  useEffect(() => {
    if (!me) return;
    const ids = me.factories.map((f) => f.id);
    if (ids.length === 1 && factoryId !== ids[0]) setFactoryId(ids[0]!);
    else if (factoryId !== 'all' && !ids.includes(factoryId)) setFactoryId('all');
  }, [me, factoryId]);
  useEffect(() => localStorage.setItem('factory', factoryId), [factoryId]);
  return <Ctx.Provider value={{ factoryId, setFactoryId }}>{children}</Ctx.Provider>;
}

export const useFactoryScope = () => useContext(Ctx);
