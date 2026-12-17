import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api, get } from '../../lib/api';
import { pname, type Product } from '../../lib/data';
import { fmtMoney, fmtQty } from '../../lib/format';
import { useSession } from '../../lib/session';
import { useListParams, useServerList } from '../../lib/useList';
import { ListSearchCard } from '../../components/ListSearchCard';
import { RecordList } from '../../components/RecordList';
import { Button } from '../../components/ui/button';
import { Chips } from '../../components/ui/chips';
import { Checkbox, Field, Input, Select } from '../../components/ui/field';
import { NumberInput } from '../../components/ui/qty';
import { Sheet } from '../../components/ui/sheet';
import { StatusLabel } from '../../components/ui/status';
import { FormError, SheetFooter } from '../../components/FormBits';

type PType = 'all' | 'RAW' | 'PACKAGING' | 'FINISHED' | 'CONSUMABLE';

export function CatalogPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const list = useListParams(['type']);
  const type = (list.filters.type || 'all') as PType;
  const res = useServerList<Product>('/products', { q: list.q, type: type === 'all' ? null : type, limit: 50 });
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      {can('stock.manage') ? <div className="flex justify-end"><Button onClick={() => setOpen(true)}><Plus className="size-5" aria-hidden />{t('common.new')}</Button></div> : null}
      <ListSearchCard list={list} total={res.status === 'success' ? res.items.length : undefined} more={res.hasNextPage} />
      <Chips<PType> label={t('common.type')} value={type} onChange={(v) => list.update({ type: v === 'all' ? null : v })} options={(['all', 'FINISHED', 'RAW', 'PACKAGING', 'CONSUMABLE'] as PType[]).map((x) => ({ value: x, label: x === 'all' ? t('common.all') : t(`ptype.${x}`) }))} />
      <RecordList
        items={res.items} rowKey={(r) => r.id} status={res.status} error={res.error} refetch={() => void res.refetch()}
        hasNextPage={res.hasNextPage} fetchingNext={res.isFetchingNextPage} fetchNext={() => void res.fetchNextPage()}
        title={(r) => pname(r)}
        meta={(r) => `${t(`ptype.${r.type}`)} · ${r.baseUnit}${r.defaultPrice ? ` · ${fmtMoney(r.defaultPrice)}` : ''}`}
        badge={(r) => (r.tracksExpiry ? <StatusLabel tone="info">{t('common.expiry')}{r.shelfLifeDays ? ` ${r.shelfLifeDays}` : ''}</StatusLabel> : null)}
        details={(r) => [
          { label: 'SKU', value: <span dir="ltr">{r.sku ?? '—'}</span> },
          { label: t('common.unit'), value: [r.baseUnit, ...r.units.map((u) => `${u.code} = ${fmtQty(Number(u.numerator) / Number(u.denominator))} ${r.baseUnit}`)].join(' · ') },
          { label: t('dash.lowStock'), value: r.lowStockThreshold ? fmtQty(r.lowStockThreshold) : '—' },
        ]}
        columns={[
          { key: 'n', header: t('common.product'), cell: (r) => pname(r) },
          { key: 's', header: 'SKU', cell: (r) => <span dir="ltr" className="num text-muted">{r.sku ?? '—'}</span> },
          { key: 't', header: t('common.type'), cell: (r) => t(`ptype.${r.type}`) },
          { key: 'u', header: t('common.unit'), cell: (r) => [r.baseUnit, ...r.units.map((u) => `${u.code}×${fmtQty(u.numerator)}`)].join(' · ') },
          { key: 'p', header: t('common.price'), cell: (r) => <span className="num">{r.defaultPrice ? fmtMoney(r.defaultPrice) : '—'}</span>, className: 'text-end' },
        ]}
      />
      {open ? <ProductForm onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

function ProductForm({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const units = useQuery({ queryKey: ['/units'], queryFn: () => get<{ items: { id: string; code: string; nameAr: string; nameFr: string }[] }>('/units').then((r) => r.items) });
  const [f, setF] = useState({ type: 'FINISHED' as Exclude<PType, 'all'>, nameAr: '', nameFr: '', sku: '', baseUnitId: '', tracksExpiry: false, shelfLifeDays: '', defaultPrice: '', lowStockThreshold: '' });
  const unit = f.baseUnitId || units.data?.[0]?.id || '';
  const m = useMutation({
    mutationFn: () => api('POST', '/products', { ...f, baseUnitId: unit, sku: f.sku || null, shelfLifeDays: f.shelfLifeDays ? Number(f.shelfLifeDays) : null, defaultPrice: f.defaultPrice || null, lowStockThreshold: f.lowStockThreshold || null }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['/products'] }); onClose(); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate(); };
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t('common.new')} footer={<SheetFooter onCancel={onClose} form="prod-form" loading={m.isPending} disabled={!f.nameAr.trim() || !f.nameFr.trim()} />}>
      <form id="prod-form" onSubmit={submit} className="grid grid-cols-2 gap-3" noValidate>
        <Field label={t('common.type')} className="col-span-2">{(id) => <Select id={id} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as typeof f.type })}>{(['FINISHED', 'RAW', 'PACKAGING', 'CONSUMABLE'] as const).map((x) => <option key={x} value={x}>{t(`ptype.${x}`)}</option>)}</Select>}</Field>
        <Field label={t('customRoles.nameAr')}>{(id) => <Input id={id} dir="rtl" lang="ar" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} />}</Field>
        <Field label={t('customRoles.nameFr')}>{(id) => <Input id={id} dir="ltr" lang="fr" value={f.nameFr} onChange={(e) => setF({ ...f, nameFr: e.target.value })} />}</Field>
        <Field label="SKU">{(id) => <Input id={id} dir="ltr" className="text-start" value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} />}</Field>
        <Field label={t('common.unit')}>{(id) => <Select id={id} value={unit} onChange={(e) => setF({ ...f, baseUnitId: e.target.value })}>{units.data?.map((u) => <option key={u.id} value={u.id}>{i18n.language === 'ar' ? u.nameAr : u.nameFr}</option>)}</Select>}</Field>
        {f.type === 'FINISHED' ? <Field label={t('common.price')}>{(id) => <NumberInput id={id} value={f.defaultPrice} onChange={(v) => setF({ ...f, defaultPrice: v })} />}</Field> : null}
        <Field label={t('dash.lowStock')}>{(id) => <NumberInput id={id} dp={6} value={f.lowStockThreshold} onChange={(v) => setF({ ...f, lowStockThreshold: v })} />}</Field>
        <div className="col-span-2"><Checkbox label={t('common.expiry')} checked={f.tracksExpiry} onChange={(e) => setF({ ...f, tracksExpiry: e.target.checked })} /></div>
        {f.tracksExpiry ? <Field label={`${t('common.expiry')} (${t('common.days')})`}>{(id) => <NumberInput id={id} dp={0} value={f.shelfLifeDays} onChange={(v) => setF({ ...f, shelfLifeDays: v })} />}</Field> : null}
        <div className="col-span-2"><FormError error={m.error} /></div>
      </form>
    </Sheet>
  );
}
