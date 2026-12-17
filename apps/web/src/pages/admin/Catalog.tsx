import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Pencil, Plus, Trash2 } from 'lucide-react';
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
  const qc = useQueryClient();
  const list = useListParams(['type', 'status']);
  const type = (list.filters.type || 'all') as PType;
  const archived = list.filters.status === 'archived';
  const res = useServerList<Product>('/products', { q: list.q, type: type === 'all' ? null : type, status: archived ? 'archived' : null, limit: 50 });
  const [open, setOpen] = useState<Product | 'new' | null>(null);
  const toggle = useMutation({
    mutationFn: (r: Product) => api('PATCH', `/products/${r.id}`, { version: r.version, archived: !r.archived }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['/products'] }),
  });
  const manage = can('stock.manage');
  return (
    <div className="flex flex-col gap-3">
      {manage ? <div className="flex justify-end"><Button onClick={() => setOpen('new')}><Plus className="size-5" aria-hidden />{t('common.new')}</Button></div> : null}
      <ListSearchCard list={list} activeFilters={archived ? 1 : 0} total={res.status === 'success' ? res.items.length : undefined} more={res.hasNextPage}>
        <Field label={t('common.status')}>
          {(id) => (
            <Select id={id} value={list.filters.status} onChange={(e) => list.update({ status: e.target.value || null })}>
              <option value="">{t('customRoles.active')}</option>
              <option value="archived">{t('customRoles.archived')}</option>
            </Select>
          )}
        </Field>
      </ListSearchCard>
      <FormError error={toggle.error} />
      <Chips<PType> label={t('common.type')} value={type} onChange={(v) => list.update({ type: v === 'all' ? null : v })} options={(['all', 'FINISHED', 'RAW', 'PACKAGING', 'CONSUMABLE'] as PType[]).map((x) => ({ value: x, label: x === 'all' ? t('common.all') : t(`ptype.${x}`) }))} />
      <RecordList
        items={res.items} rowKey={(r) => r.id} status={res.status} error={res.error} refetch={() => void res.refetch()}
        hasNextPage={res.hasNextPage} fetchingNext={res.isFetchingNextPage} fetchNext={() => void res.fetchNextPage()}
        title={(r) => pname(r)}
        meta={(r) => `${t(`ptype.${r.type}`)} · ${r.baseUnit}${r.defaultPrice ? ` · ${fmtMoney(r.defaultPrice)}` : ''}`}
        actions={manage ? (r) => (
          <>
            {!r.archived ? <Button size="sm" variant="secondary" onClick={() => setOpen(r)}><Pencil className="size-4" aria-hidden />{t('common.edit')}</Button> : null}
            <Button size="sm" variant={r.archived ? 'secondary' : 'danger'} loading={toggle.isPending && toggle.variables?.id === r.id} onClick={() => toggle.mutate(r)}>
              {r.archived ? <ArchiveRestore className="size-4" aria-hidden /> : <Archive className="size-4" aria-hidden />}
              {r.archived ? t('customRoles.restore') : t('customRoles.archive')}
            </Button>
          </>
        ) : undefined}
        badge={(r) => (r.archived ? <StatusLabel tone="neutral">{t('customRoles.archived')}</StatusLabel> : r.tracksExpiry ? <StatusLabel tone="info">{t('common.expiry')}{r.shelfLifeDays ? ` ${r.shelfLifeDays}` : ''}</StatusLabel> : null)}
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
      {open ? <ProductForm product={open === 'new' ? null : open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

type PackRow = { unitId: string; numerator: string };

function ProductForm({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const units = useQuery({ queryKey: ['/units'], queryFn: () => get<{ items: { id: string; code: string; nameAr: string; nameFr: string }[] }>('/units').then((r) => r.items) });
  const [f, setF] = useState({
    type: (product?.type ?? 'FINISHED') as Exclude<PType, 'all'>, nameAr: product?.nameAr ?? '', nameFr: product?.nameFr ?? '', sku: product?.sku ?? '', baseUnitId: product?.baseUnitId ?? '',
    tracksExpiry: product?.tracksExpiry ?? false, shelfLifeDays: product?.shelfLifeDays ? String(product.shelfLifeDays) : '', defaultPrice: product?.defaultPrice ?? '', lowStockThreshold: product?.lowStockThreshold ?? '',
  });
  const [packs, setPacks] = useState<PackRow[]>(product?.units.map((u) => ({ unitId: u.unitId, numerator: String(Number(u.numerator) / Number(u.denominator)) })) ?? []);
  const unit = f.baseUnitId || units.data?.[0]?.id || '';
  const uname = (u: { nameAr: string; nameFr: string }) => (i18n.language === 'ar' ? u.nameAr : u.nameFr);
  const baseUnitRow = units.data?.find((u) => u.id === (product?.baseUnitId ?? unit));
  const baseName = baseUnitRow ? uname(baseUnitRow) : (product?.baseUnit ?? '');
  const packList = packs.filter((p) => p.unitId && Number(p.numerator) > 0 && p.unitId !== unit).map((p) => ({ unitId: p.unitId, numerator: p.numerator }));
  const m = useMutation({
    mutationFn: () => {
      const common = { nameAr: f.nameAr, nameFr: f.nameFr, sku: f.sku || null, tracksExpiry: f.tracksExpiry, shelfLifeDays: f.tracksExpiry && f.shelfLifeDays ? Number(f.shelfLifeDays) : null, lowStockThreshold: f.lowStockThreshold || null, units: packList };
      return product
        ? api('PATCH', `/products/${product.id}`, { ...common, version: product.version, ...(product.type === 'FINISHED' ? { defaultPrice: f.defaultPrice || null } : {}) })
        : api('POST', '/products', { ...common, type: f.type, baseUnitId: unit, defaultPrice: f.defaultPrice || null });
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['/products'] }); onClose(); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate(); };
  const setPack = (i: number, patch: Partial<PackRow>) => setPacks(packs.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={product ? t('common.edit') : t('common.new')} footer={<SheetFooter onCancel={onClose} form="prod-form" loading={m.isPending} disabled={!f.nameAr.trim() || !f.nameFr.trim() || !unit} />}>
      <form id="prod-form" onSubmit={submit} className="grid grid-cols-2 gap-3" noValidate>
        {product ? null : <Field label={t('common.type')} className="col-span-2">{(id) => <Select id={id} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as typeof f.type })}>{(['FINISHED', 'RAW', 'PACKAGING', 'CONSUMABLE'] as const).map((x) => <option key={x} value={x}>{t(`ptype.${x}`)}</option>)}</Select>}</Field>}
        <Field label={t('customRoles.nameAr')}>{(id) => <Input id={id} dir="rtl" lang="ar" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} />}</Field>
        <Field label={t('customRoles.nameFr')}>{(id) => <Input id={id} dir="ltr" lang="fr" value={f.nameFr} onChange={(e) => setF({ ...f, nameFr: e.target.value })} />}</Field>
        <Field label="SKU">{(id) => <Input id={id} dir="ltr" className="text-start" value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} />}</Field>
        {product ? (
          <Field label={t('common.unit')}>{(id) => <Input id={id} value={baseName} disabled />}</Field>
        ) : (
          <Field label={t('common.unit')}>{(id) => <Select id={id} value={unit} onChange={(e) => setF({ ...f, baseUnitId: e.target.value })}>{units.data?.map((u) => <option key={u.id} value={u.id}>{uname(u)}</option>)}</Select>}</Field>
        )}
        {(product?.type ?? f.type) === 'FINISHED' ? <Field label={t('common.price')}>{(id) => <NumberInput id={id} value={f.defaultPrice} onChange={(v) => setF({ ...f, defaultPrice: v })} />}</Field> : null}
        <Field label={t('dash.lowStock')}>{(id) => <NumberInput id={id} dp={6} value={f.lowStockThreshold} onChange={(v) => setF({ ...f, lowStockThreshold: v })} />}</Field>
        <div className="col-span-2"><Checkbox label={t('common.expiry')} checked={f.tracksExpiry} onChange={(e) => setF({ ...f, tracksExpiry: e.target.checked })} /></div>
        {f.tracksExpiry ? <Field label={`${t('common.expiry')} (${t('common.days')})`}>{(id) => <NumberInput id={id} dp={0} value={f.shelfLifeDays} onChange={(v) => setF({ ...f, shelfLifeDays: v })} />}</Field> : null}

        <fieldset className="col-span-2 flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t('settings.packs')} <span className="font-normal text-muted">({t('settings.inBase', { unit: baseName })})</span></legend>
          {packs.map((p, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto_7rem_auto] items-center gap-2">
              <Select aria-label={t('common.unit')} value={p.unitId} onChange={(e) => setPack(i, { unitId: e.target.value })}>
                <option value="">{t('common.pick')}</option>
                {units.data?.filter((u) => u.id !== unit).map((u) => <option key={u.id} value={u.id}>{uname(u)}</option>)}
              </Select>
              <span className="text-sm text-muted">=</span>
              <NumberInput label={`${t('common.qty')} ${baseName}`} dp={6} value={p.numerator} onChange={(v) => setPack(i, { numerator: v })} />
              <Button size="sm" variant="ghost" aria-label={t('common.remove')} onClick={() => setPacks(packs.filter((_, j) => j !== i))}><Trash2 className="size-4" aria-hidden /></Button>
            </div>
          ))}
          <Button size="sm" variant="secondary" className="self-start" onClick={() => setPacks([...packs, { unitId: '', numerator: '' }])}><Plus className="size-4" aria-hidden />{t('common.addRow')}</Button>
        </fieldset>
        <div className="col-span-2"><FormError error={m.error} duplicate="errors.duplicate" /></div>
      </form>
    </Sheet>
  );
}
