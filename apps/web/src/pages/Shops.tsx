import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Phone, Plus } from 'lucide-react';
import { ListSearchCard } from '../components/ListSearchCard';
import { Button } from '../components/ui/button';
import { Chips } from '../components/ui/chips';
import { Field, Input } from '../components/ui/field';
import { Sheet } from '../components/ui/sheet';
import { StatusLabel } from '../components/ui/status';
import { EmptyState, ErrorState, SkeletonRows } from '../components/ui/states';
import { api } from '../lib/api';
import { errorText } from '../lib/errors';
import { fmtDate, fmtMoney, fmtQty } from '../lib/format';
import { useSession } from '../lib/session';
import { useListParams, useServerList } from '../lib/useList';

export interface ShopRow {
  id: string;
  number: number;
  label: string;
  name: string | null;
  ownerName: string | null;
  phone: string | null;
  locationText: string | null;
  nextVisitOn: string | null;
  overdue: boolean;
  consignedQty: string;
  consignedValue: string;
  receivable: string;
  credit: string;
}

type Due = 'all' | 'due' | 'overdue' | 'today' | 'upcoming';

export function VisitBadge({ s }: { s: { nextVisitOn: string | null; overdue: boolean } }) {
  const { t } = useTranslation();
  if (!s.nextVisitOn) return null;
  if (s.overdue) return <StatusLabel tone="danger">{t('shops.overdue')}</StatusLabel>;
  const today = new Date().toISOString().slice(0, 10);
  if (s.nextVisitOn === today) return <StatusLabel tone="info">{t('shops.today')}</StatusLabel>;
  return <StatusLabel tone="neutral">{fmtDate(s.nextVisitOn)}</StatusLabel>;
}

export function ShopsPage({ defaultDue = 'all' }: { defaultDue?: Due }) {
  const { t, i18n } = useTranslation();
  const { me, can } = useSession();
  const list = useListParams(['due']);
  const due = (list.filters.due || defaultDue) as Due;
  const res = useServerList<ShopRow>('/shops', { q: list.q, due: due === 'all' ? null : due, limit: 30 });
  const [creating, setCreating] = useState(false);
  const Chevron = i18n.dir() === 'rtl' ? ChevronLeft : ChevronRight;
  const canCreate = me?.role === 'DRIVER' || can('sales.manage');

  return (
    <div className="flex flex-col gap-3">
      {canCreate ? (
        <div className="flex justify-end">
          <Button onClick={() => setCreating(true)}>
            <Plus className="size-5" aria-hidden />
            {t('shops.new')}
          </Button>
        </div>
      ) : null}
      <ListSearchCard list={list} total={res.status === 'success' ? res.items.length : undefined} more={res.hasNextPage} />
      <Chips<Due>
        label={t('shops.nextVisit')}
        value={due}
        onChange={(v) => list.update({ due: v === defaultDue ? null : v })}
        options={[
          { value: 'all', label: t('common.all') },
          { value: 'due', label: t('shops.due') },
          { value: 'overdue', label: t('shops.overdue') },
          { value: 'today', label: t('shops.today') },
          { value: 'upcoming', label: t('shops.upcoming') },
        ]}
      />
      {res.status === 'pending' ? (
        <SkeletonRows />
      ) : res.status === 'error' ? (
        <ErrorState error={res.error} onRetry={() => void res.refetch()} />
      ) : res.items.length === 0 ? (
        <EmptyState />
      ) : (
        <ul data-records className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {res.items.map((s) => (
            <li key={s.id} className="flex items-stretch rounded-[var(--radius-card)] border border-line bg-surface">
              <Link to={`/shops/${s.id}`} className="flex min-w-0 flex-1 flex-col gap-1 p-3">
                <div className="flex items-start gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium">{s.label}</span>
                  <VisitBadge s={s} />
                  <Chevron className="size-5 shrink-0 text-muted" aria-hidden />
                </div>
                <div className="num flex flex-wrap gap-x-3 text-sm text-muted">
                  {Number(s.consignedQty) > 0 ? <span>{t('shops.consigned')}: {fmtQty(s.consignedQty)}</span> : null}
                  {Number(s.receivable) > 0 ? <span className="text-danger">{t('shops.receivable')}: {fmtMoney(s.receivable)}</span> : null}
                  {s.ownerName || s.locationText ? <span className="truncate">{[s.ownerName, s.locationText].filter(Boolean).join(' · ')}</span> : null}
                </div>
              </Link>
              {s.phone ? (
                <a href={`tel:${s.phone}`} className="flex w-12 shrink-0 items-center justify-center border-s border-line text-primary" aria-label={`${t('shops.call')} ${s.label}`}>
                  <Phone className="size-5" aria-hidden />
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {res.hasNextPage ? (
        <Button variant="secondary" className="self-center" loading={res.isFetchingNextPage} onClick={() => void res.fetchNextPage()}>
          {t('common.loadMore')}
        </Button>
      ) : null}
      {creating ? <ShopForm onClose={() => setCreating(false)} /> : null}
    </div>
  );
}

/** Quick creation: every field optional, an internal number is generated. */
export function ShopForm({ onClose, onCreated }: { onClose: () => void; onCreated?: (id: string) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [f, setF] = useState({ name: '', ownerName: '', phone: '', locationText: '', notes: '' });
  const m = useMutation({
    mutationFn: () => api<{ id: string; label: string; possibleDuplicates: { label: string }[] }>('POST', '/shops', f),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['/shops'] });
      onClose();
      if (onCreated) onCreated(r.id);
      else nav(`/shops/${r.id}`, { state: { created: r.label, duplicates: r.possibleDuplicates.map((d) => d.label) } });
    },
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate();
  };
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('shops.new')}
      footer={
        <Button type="submit" form="shop-form" className="w-full" loading={m.isPending}>
          {t('common.save')}
        </Button>
      }
    >
      <form id="shop-form" onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <Field label={t('shops.name')}>{(id) => <Input id={id} value={f.name} onChange={set('name')} autoComplete="off" />}</Field>
        <Field label={t('shops.phone')}>{(id) => <Input id={id} dir="ltr" type="tel" inputMode="tel" value={f.phone} onChange={set('phone')} className="num text-start" />}</Field>
        <Field label={t('shops.owner')}>{(id) => <Input id={id} value={f.ownerName} onChange={set('ownerName')} />}</Field>
        <Field label={t('shops.location')}>{(id) => <Input id={id} value={f.locationText} onChange={set('locationText')} />}</Field>
        <Field label={t('common.notes')}>{(id) => <Input id={id} value={f.notes} onChange={set('notes')} />}</Field>
        {m.error ? <p role="alert" className="rounded-[var(--radius-input)] bg-danger-pale px-3 py-2 text-sm text-danger">{errorText(t, m.error)}</p> : null}
      </form>
    </Sheet>
  );
}
