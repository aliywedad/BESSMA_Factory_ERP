import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PackageCheck, Trash } from 'lucide-react';
import { addDays, businessDate } from '@bessma/shared';
import { api, get, qs } from '../../lib/api';
import { pname } from '../../lib/data';
import { fmtDate, fmtMoney, fmtQty } from '../../lib/format';
import { useSession } from '../../lib/session';
import { useFactoryScope } from '../../lib/factoryScope';
import { useListParams } from '../../lib/useList';
import { ListSearchCard } from '../../components/ListSearchCard';
import { RecordList } from '../../components/RecordList';
import { Button } from '../../components/ui/button';
import { Chips } from '../../components/ui/chips';
import { Field, Input } from '../../components/ui/field';
import { NumberInput } from '../../components/ui/qty';
import { Sheet } from '../../components/ui/sheet';
import { StatusLabel } from '../../components/ui/status';
import { FormError, SheetFooter } from '../../components/FormBits';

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
      <ListSearchCard list={list} total={q.data?.length} />
      <Chips<Tab> label={t('stockp.location')} value={tab} onChange={(v) => list.update({ type: v === 'all' ? null : v })} options={tabs.map((x) => ({ value: x, label: x === 'all' ? t('stockp.all') : t(`cat.${x}`) }))} />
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
