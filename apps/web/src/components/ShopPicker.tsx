import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus, Search } from 'lucide-react';
import type { Page } from '@bessma/shared';
import { get, qs } from '../lib/api';
import { useDebounced } from '../lib/useList';
import type { ShopRow } from '../pages/Shops';
import { ShopForm, VisitBadge } from '../pages/Shops';
import { Button } from './ui/button';

/** Server-side shop search with quick creation. */
export function ShopPicker({ onPick }: { onPick: (id: string) => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim());
  const [creating, setCreating] = useState(false);
  const res = useQuery({ queryKey: ['/shops', 'picker', dq], queryFn: () => get<Page<ShopRow>>(`/shops${qs({ q: dq, limit: 20 })}`) });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('common.search')} aria-label={t('common.search')} className="min-h-[44px] w-full rounded-[var(--radius-input)] border border-line bg-surface ps-9 pe-3" />
        </div>
        <Button variant="secondary" onClick={() => setCreating(true)} aria-label={t('shops.new')}>
          <Plus className="size-5" aria-hidden />
        </Button>
      </div>
      <ul className="flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
        {res.data?.items.map((s) => (
          <li key={s.id}>
            <button type="button" onClick={() => onPick(s.id)} className="flex min-h-12 w-full cursor-pointer items-center gap-2 px-3 text-start hover:bg-bg">
              <span className="min-w-0 flex-1 truncate font-medium">{s.label}</span>
              <VisitBadge s={s} />
            </button>
          </li>
        ))}
      </ul>
      {creating ? <ShopForm onClose={() => setCreating(false)} onCreated={onPick} /> : null}
    </div>
  );
}
