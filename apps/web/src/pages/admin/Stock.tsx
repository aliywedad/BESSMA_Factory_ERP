import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PackageCheck, PackagePlus, Plus, Trash, Trash2 } from 'lucide-react';
import { addDays, businessDate } from '@bessma/shared';
import { api, get, qs } from '../../lib/api';
import { pname, useProducts } from '../../lib/data';
import { fmtDate, fmtMoney, fmtQty } from '../../lib/format';
import { useSession } from '../../lib/session';
import { useFactoryScope } from '../../lib/factoryScope';
import { useListParams } from '../../lib/useList';
import { ListSearchCard } from '../../components/ListSearchCard';
import { RecordList } from '../../components/RecordList';
import { Button } from '../../components/ui/button';
import { Chips } from '../../components/ui/chips';
import { Field, Input, Select } from '../../components/ui/field';
import { NumberInput } from '../../components/ui/qty';
import { Sheet } from '../../components/ui/sheet';
import { StatusLabel } from '../../components/ui/status';
import { FactoryField, FormError, SheetFooter, useDefaultFactory } from '../../components/FormBits';

interface Row { locationId: string; locationType: string; locationAr: string; locationFr: string; factoryId: string; lorry: string | null; shop: string | null; productId: string; nameAr: string; nameFr: string; unit: string; lotId: string; lot: string; expiresOn: string | null; qty: string; value: string | null; unitCost: string | null }
type Tab = 'all' | 'RAW' | 'PACKAGING' | 'FINISHED' | 'QUARANTINE' | 'LORRY' | 'SHOP_CONSIGNMENT';

/** Current stock — an "as of now" view: search, no date window. */
export function StockPage() {
  const { t, i18n } = useTranslation();
  const { can } = useSession();
  const { factoryId } = useFactoryScope();
  const list = useListParams(['type']);
  const tab = (list.filters.type || 'all') as Tab;
  const q = useQuery({ queryKey: ['/stock', factoryId, tab, list.q], queryFn: () => get<{ items: Row[] }>(`/stock${qs({ factoryId, type: tab === 'all' ? null : tab, q: list.q })}`).then((r) => r.items) });
  const [act, setAct] = useState<{ kind: 'release' | 'dispose'; row: Row } | null>(null);
  const [opening, setOpening] = useState(false);
  const today = businessDate();
  const loc = (r: Row) => (r.shop ?? (i18n.language === 'ar' ? r.locationAr : r.locationFr));
  const expiry = (r: Row) => (!r.expiresOn ? null : r.expiresOn < today ? <StatusLabel tone="danger">{t('stockp.expired')}</StatusLabel> : r.expiresOn <= addDays(today, 7) ? <StatusLabel tone="warning">{fmtDate(r.expiresOn)}</StatusLabel> : null);
  const actions = (r: Row) =>
    r.locationType === 'QUARANTINE' && !r.lorry && can('stock.manage') ? (
      <>
        <Button size="sm" variant="secondary" onClick={() => setAct({ kind: 'release', row: r })}><PackageCheck className="size-4" aria-hidden />{t('stockp.release')}</Button>
        <Button size="sm" variant="danger" onClick={() => setAct({ kind: 'dispose', row: r })}><Trash className="size-4" aria-hidden />{t('stockp.dispose')}</Button>
      </>
    ) : null;
  const tabs: Tab[] = ['all', 'FINISHED', 'RAW', 'PACKAGING', 'QUARANTINE', 'LORRY', 'SHOP_CONSIGNMENT'];
  return (
    <div className="flex flex-col gap-3">
      {can('stock.manage') && can('cost.view') ? (
        <div className="flex justify-end"><Button onClick={() => setOpening(true)}><PackagePlus className="size-5" aria-hidden />{t('stockp.opening')}</Button></div>
      ) : null}
      <ListSearchCard list={list} total={q.data?.length} />
      <Chips<Tab> label={t('stockp.location')} value={tab} onChange={(v) => list.update({ type: v === 'all' ? null : v })} options={tabs.map((x) => ({ value: x, label: x === 'all' ? t('stockp.all') : x === 'RAW' ? t('stockp.rawTab') : t(`cat.${x}`) }))} />
      <RecordList
        items={q.data ?? []} rowKey={(r) => `${r.locationId}-${r.lotId}`} status={q.status} error={q.error} refetch={() => void q.refetch()}
        title={(r) => pname(r)}
        meta={(r) => `${loc(r)} · ${fmtQty(r.qty)} ${r.unit}`}
        badge={expiry}
        details={(r) => [
          { label: t('common.lot'), value: <span dir="ltr">{r.lot}</span> },
          { label: t('common.expiry'), value: r.expiresOn ? fmtDate(r.expiresOn) : '—' },
          ...(r.value !== null ? [{ label: t('common.value'), value: fmtMoney(r.value) }, { label: t('production.unitCost'), value: fmtMoney(r.unitCost!) }] : []),
        ]}
        actions={can('stock.manage') ? actions : undefined}
        columns={[
          { key: 'p', header: t('common.product'), cell: (r) => pname(r) },
          { key: 'l', header: t('stockp.location'), cell: (r) => loc(r) },
          { key: 'lot', header: t('common.lot'), cell: (r) => <span dir="ltr" className="num text-muted">{r.lot}</span> },
          { key: 'e', header: t('common.expiry'), cell: (r) => <span className="num">{r.expiresOn ? fmtDate(r.expiresOn) : '—'}</span> },
          { key: 'q', header: t('common.qty'), cell: (r) => <span className="num font-medium">{fmtQty(r.qty)} {r.unit}</span>, className: 'text-end' },
          ...(q.data?.[0]?.value !== null ? [{ key: 'v', header: t('common.value'), cell: (r: Row) => <span className="num">{r.value !== null ? fmtMoney(r.value) : '—'}</span>, className: 'text-end' }] : []),
        ]}
      />
      {act ? <QuarantineSheet {...act} onClose={() => setAct(null)} /> : null}
      {opening ? <OpeningStockSheet onClose={() => setOpening(false)} /> : null}
    </div>
  );
}

function QuarantineSheet({ kind, row, onClose }: { kind: 'release' | 'dispose'; row: Row; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [qty, setQty] = useState(String(Number(row.qty)));
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => api('POST', `/quarantine/${kind}`, { factoryId: row.factoryId, reason: reason || null, lines: [{ productId: row.productId, lotId: row.lotId, qty }] }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['/stock'] }); onClose(); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate(); };
  return (
    <Sheet open kind="nav" onOpenChange={(o) => !o && onClose()} title={`${t(`stockp.${kind}`)} · ${pname(row)}`} footer={<SheetFooter onCancel={onClose} form="q-form" loading={m.isPending} disabled={!(Number(qty) > 0) || Number(qty) > Number(row.qty) || (kind === 'dispose' && !reason.trim())} label={t('common.confirm')} />}>
      <form id="q-form" onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <p className="num text-sm text-muted">{t('common.lot')} <span dir="ltr">{row.lot}</span> · {t('common.available')} {fmtQty(row.qty)}</p>
        <Field label={t('common.qty')}>{(id) => <NumberInput id={id} dp={6} value={qty} max={Number(row.qty)} onChange={setQty} />}</Field>
        <Field label={kind === 'dispose' ? t('stockp.reason') : `${t('stockp.reason')} (${t('common.optional')})`}>{(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <FormError error={m.error} />
      </form>
    </Sheet>
  );
}

interface OLine { productId: string; qty: string; unitId: string; unitCost: string; lotCode: string; expiresOn: string }
const emptyOLine: OLine = { productId: '', qty: '', unitId: '', unitCost: '', lotCode: '', expiresOn: '' };

/** Goods already on hand when starting with the app: quantity and cost per unit, brought in once. */
function OpeningStockSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [factoryId, setFactoryId] = useState(useDefaultFactory());
  const [date, setDate] = useState(businessDate());
  const [lines, setLines] = useState<OLine[]>([{ ...emptyOLine }]);
  const products = useProducts();
  const setLine = (i: number, patch: Partial<OLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const ready = lines.filter((l) => l.productId && Number(l.qty) > 0);
  const complete = ready.length > 0 && ready.every((l) => l.unitCost !== '');
  const total = ready.reduce((sum, l) => sum + Number(l.qty) * Number(l.unitCost || 0), 0);
  const m = useMutation({
    mutationFn: () => api('POST', '/stock/opening', {
      factoryId, businessDate: date,
      lines: ready.map((l) => ({ productId: l.productId, qty: l.qty, unitId: l.unitId || products.data?.find((p) => p.id === l.productId)?.baseUnitId, unitCost: l.unitCost, lotCode: l.lotCode || null, expiresOn: l.expiresOn || null })),
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['/stock'] }); void qc.invalidateQueries({ queryKey: ['/dashboard'] }); onClose(); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (complete) m.mutate(); };
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t('stockp.opening')} footer={<SheetFooter onCancel={onClose} form="opening-form" loading={m.isPending} disabled={!complete} label={`${t('common.save')} · ${fmtMoney(total)}`} />}>
      <form id="opening-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <div className="grid grid-cols-2 gap-3">
          <FactoryField value={factoryId} onChange={setFactoryId} />
          <Field label={t('common.date')}>{(id) => <Input id={id} type="date" dir="ltr" className="num" max={businessDate()} value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t('purchase.lines')}</legend>
          {lines.map((l, i) => {
            const p = products.data?.find((x) => x.id === l.productId);
            const units = p ? [{ unitId: p.baseUnitId, code: p.baseUnit }, ...p.units] : [];
            return (
              <div key={i} className="grid grid-cols-2 gap-2 rounded-[var(--radius-card)] border border-line p-2">
                <Select aria-label={t('common.product')} className="col-span-2" value={l.productId} onChange={(e) => setLine(i, { productId: e.target.value, unitId: '' })}>
                  <option value="">{t('common.product')}</option>
                  {products.data?.map((x) => <option key={x.id} value={x.id}>{pname(x)}</option>)}
                </Select>
                <label className="flex min-w-0 flex-col gap-0.5 text-xs text-muted">{t('common.qty')}
                  <NumberInput label={t('common.qty')} dp={6} value={l.qty} onChange={(v) => setLine(i, { qty: v })} />
                </label>
                <label className="flex min-w-0 flex-col gap-0.5 text-xs text-muted">{t('common.unit')}
                  <Select aria-label={t('common.unit')} value={l.unitId || p?.baseUnitId || ''} onChange={(e) => setLine(i, { unitId: e.target.value })}>
                    {units.map((u) => <option key={u.unitId} value={u.unitId}>{u.code}{'numerator' in u ? ` (${Number((u as { numerator: string }).numerator)})` : ''}</option>)}
                  </Select>
                </label>
                <label className="flex min-w-0 flex-col gap-0.5 text-xs text-muted">{t('stockp.unitCost')}
                  <NumberInput label={t('stockp.unitCost')} dp={8} value={l.unitCost} onChange={(v) => setLine(i, { unitCost: v })} />
                </label>
                <div className="flex items-end justify-between gap-1 pb-2">
                  <span className="num text-sm">{fmtMoney(Number(l.qty || 0) * Number(l.unitCost || 0))}</span>
                  {lines.length > 1 ? <Button size="icon" variant="ghost" aria-label={t('common.remove')} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 className="size-4 text-danger" aria-hidden /></Button> : null}
                </div>
                {p?.tracksExpiry ? (
                  <>
                    <Input aria-label={t('common.lot')} placeholder={t('common.lot')} dir="ltr" className="text-start" value={l.lotCode} onChange={(e) => setLine(i, { lotCode: e.target.value })} />
                    <Input aria-label={t('common.expiry')} type="date" dir="ltr" className="num" value={l.expiresOn} onChange={(e) => setLine(i, { expiresOn: e.target.value })} />
                  </>
                ) : null}
              </div>
            );
          })}
          <Button variant="ghost" size="sm" className="self-start" onClick={() => setLines([...lines, { ...emptyOLine }])}><Plus className="size-4" aria-hidden />{t('common.addRow')}</Button>
        </fieldset>
        <FormError error={m.error} />
      </form>
    </Sheet>
  );
}
