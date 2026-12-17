import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { businessDate, D } from '@bessma/shared';
import { api, get, qs } from '../../lib/api';
import { pname, useProducts } from '../../lib/data';
import { fmtDate, fmtMoney, fmtQty } from '../../lib/format';
import { useSession } from '../../lib/session';
import { useFactoryScope } from '../../lib/factoryScope';
import { useListParams, useServerList } from '../../lib/useList';
import { ListSearchCard } from '../../components/ListSearchCard';
import { RecordList } from '../../components/RecordList';
import { Button } from '../../components/ui/button';
import { Checkbox, Field, Input, Select } from '../../components/ui/field';
import { NumberInput } from '../../components/ui/qty';
import { Sheet } from '../../components/ui/sheet';
import { StatusLabel } from '../../components/ui/status';
import { FactoryField, FormError, SheetFooter, useDefaultFactory } from '../../components/FormBits';

interface Row { id: string; number: string; businessDate: string; productAr: string; productFr: string; lot: string; expiresOn: string | null; plannedQty: string | null; goodQty: string; rejectedQty: string; abnormalLoss: boolean; reason: string | null; yieldPct: string | null; inputValue: string | null; outputValue: string | null; abnormalValue: string | null; unitCost: string | null }

export function ProductionPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const { factoryId } = useFactoryScope();
  const list = useListParams();
  const res = useServerList<Row>('/production-batches', { q: list.q, from: list.from, to: list.to, all: list.all ? 1 : null, factoryId, limit: 30 });
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      {can('production.manage') ? <div className="flex justify-end"><Button onClick={() => setOpen(true)}><Plus className="size-5" aria-hidden />{t('production.new')}</Button></div> : null}
      <ListSearchCard list={list} dates range={res.range} total={res.status === 'success' ? res.items.length : undefined} more={res.hasNextPage} />
      <RecordList
        items={res.items} rowKey={(r) => r.id} status={res.status} error={res.error} refetch={() => void res.refetch()}
        hasNextPage={res.hasNextPage} fetchingNext={res.isFetchingNextPage} fetchNext={() => void res.fetchNextPage()}
        title={(r) => pname({ nameAr: r.productAr, nameFr: r.productFr })}
        meta={(r) => <><span dir="ltr">{r.number}</span> · {fmtQty(r.goodQty)} · {fmtDate(r.businessDate)}</>}
        badge={(r) => (r.yieldPct ? <StatusLabel tone={Number(r.yieldPct) >= 97 ? 'success' : 'warning'}>{r.yieldPct}%</StatusLabel> : null)}
        details={(r) => [
          { label: t('common.lot'), value: <span dir="ltr">{r.lot}</span> },
          { label: t('common.expiry'), value: r.expiresOn ? fmtDate(r.expiresOn) : '—' },
          { label: t('production.planned'), value: r.plannedQty ? fmtQty(r.plannedQty) : '—' },
          { label: t('production.rejected'), value: fmtQty(r.rejectedQty) },
          ...(r.unitCost ? [{ label: t('production.inputCost'), value: fmtMoney(r.inputValue!) }, { label: t('production.unitCost'), value: fmtMoney(r.unitCost) }] : []),
          ...(r.abnormalLoss ? [{ label: t('production.abnormal'), value: `${fmtMoney(r.abnormalValue ?? 0)} · ${r.reason ?? ''}` }] : []),
        ]}
        columns={[
          { key: 'n', header: t('common.number'), cell: (r) => <span dir="ltr" className="num">{r.number}</span> },
          { key: 'd', header: t('common.date'), cell: (r) => <span className="num">{fmtDate(r.businessDate)}</span> },
          { key: 'p', header: t('production.output'), cell: (r) => pname({ nameAr: r.productAr, nameFr: r.productFr }) },
          { key: 'g', header: t('production.good'), cell: (r) => <span className="num">{fmtQty(r.goodQty)}</span>, className: 'text-end' },
          { key: 'r', header: t('production.rejected'), cell: (r) => <span className="num">{fmtQty(r.rejectedQty)}</span>, className: 'text-end' },
          { key: 'y', header: t('production.yield'), cell: (r) => <span className="num">{r.yieldPct ? `${r.yieldPct}%` : '—'}</span>, className: 'text-end' },
          { key: 'c', header: t('production.unitCost'), cell: (r) => <span className="num">{r.unitCost ? fmtMoney(r.unitCost) : '—'}</span>, className: 'text-end' },
          { key: 'l', header: t('common.lot'), cell: (r) => <span dir="ltr" className="num text-muted">{r.lot}</span> },
        ]}
      />
      {open ? <BatchForm onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

interface StockRow { productId: string; qty: string; lotId: string; lot: string; expiresOn: string | null; locationType: string }

function BatchForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [factoryId, setFactoryId] = useState(useDefaultFactory());
  const finished = useProducts('FINISHED');
  const all = useProducts();
  const stock = useQuery({ queryKey: ['/stock', factoryId, 'inputs'], queryFn: () => get<{ items: StockRow[] }>(`/stock${qs({ factoryId })}`).then((r) => r.items.filter((x) => x.locationType === 'RAW' || x.locationType === 'PACKAGING')) });
  const [outputId, setOutputId] = useState('');
  const [date, setDate] = useState(businessDate());
  const [planned, setPlanned] = useState('');
  const [good, setGood] = useState('');
  // losses follow planned − good until the user types their own figure
  const [rejectedInput, setRejected] = useState<string | null>(null);
  const autoRejected = /^\d+(\.\d+)?$/.test(planned) && /^\d+(\.\d+)?$/.test(good) ? D.max(new D(planned).minus(good), 0).toString() : '';
  const rejected = rejectedInput ?? autoRejected;
  const [abnormal, setAbnormal] = useState(false);
  const [reason, setReason] = useState('');
  const [inputs, setInputs] = useState<{ productId: string; qty: string }[]>([{ productId: '', qty: '' }]);
  const avail = (pid: string) => (stock.data ?? []).filter((s) => s.productId === pid).reduce((t, s) => t + Number(s.qty), 0);
  const shortage = inputs.some((i) => i.productId && Number(i.qty || 0) > avail(i.productId));
  const yieldPct = Number(planned) > 0 && Number(good) > 0 ? ((Number(good) / Number(planned)) * 100).toFixed(1) : null;
  const inputProducts = all.data?.filter((p) => p.type !== 'FINISHED') ?? [];

  const m = useMutation({
    mutationFn: () => api('POST', '/production-batches', {
      factoryId, businessDate: date, outputProductId: outputId, plannedQty: planned || null, goodQty: good, rejectedQty: rejected || '0',
      abnormalLoss: abnormal, reason: reason || null, inputs: inputs.filter((i) => i.productId && Number(i.qty) > 0),
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['/production-batches'] }); void qc.invalidateQueries({ queryKey: ['/stock'] }); onClose(); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate(); };

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t('production.new')} footer={<SheetFooter onCancel={onClose} form="batch-form" loading={m.isPending} disabled={!outputId || !(Number(good) > 0) || shortage || !inputs.some((i) => i.productId && Number(i.qty) > 0) || (abnormal && !reason)} />}>
      <form id="batch-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <div className="grid grid-cols-2 gap-3">
          <FactoryField value={factoryId} onChange={setFactoryId} />
          <Field label={t('common.date')}>{(id) => <Input id={id} type="date" dir="ltr" className="num" max={businessDate()} value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
          <Field label={t('production.output')} className="col-span-2">{(id) => (
            <Select id={id} value={outputId} onChange={(e) => setOutputId(e.target.value)}>
              <option value="">{t('common.pick')}</option>
              {finished.data?.map((p) => <option key={p.id} value={p.id}>{pname(p)}</option>)}
            </Select>)}
          </Field>
          <Field label={t('production.planned')}>{(id) => <NumberInput id={id} dp={6} value={planned} onChange={setPlanned} />}</Field>
          <Field label={t('production.good')}>{(id) => <NumberInput id={id} dp={6} value={good} onChange={setGood} />}</Field>
          <Field label={t('production.rejected')}>{(id) => <NumberInput id={id} dp={6} value={rejected} onChange={(v) => setRejected(v)} />}</Field>
          <div className="flex items-end">{yieldPct ? <p className="num pb-3 text-sm">{t('production.yield')}: <b>{yieldPct}%</b></p> : null}</div>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t('production.inputs')}</legend>
          {inputs.map((inp, i) => {
            const a = inp.productId ? avail(inp.productId) : null;
            const p = inputProducts.find((x) => x.id === inp.productId);
            return (
              <div key={i} className="grid grid-cols-[1fr_7rem_auto] items-start gap-2">
                <Select aria-label={t('common.product')} value={inp.productId} onChange={(e) => setInputs(inputs.map((x, j) => (j === i ? { ...x, productId: e.target.value } : x)))}>
                  <option value="">{t('common.product')}</option>
                  {inputProducts.map((x) => <option key={x.id} value={x.id}>{pname(x)}</option>)}
                </Select>
                <div>
                  <NumberInput label={t('common.qty')} dp={6} value={inp.qty} max={a ?? undefined} onChange={(v) => setInputs(inputs.map((x, j) => (j === i ? { ...x, qty: v } : x)))} />
                  {a !== null ? <p className={`num mt-0.5 text-xs ${Number(inp.qty || 0) > a ? 'text-danger' : 'text-muted'}`}>{t('common.available')} {fmtQty(a)} {p?.baseUnit}</p> : null}
                </div>
                {inputs.length > 1 ? <Button size="icon" variant="ghost" aria-label={t('common.remove')} onClick={() => setInputs(inputs.filter((_, j) => j !== i))}><Trash2 className="size-4 text-danger" aria-hidden /></Button> : <span className="w-11" />}
              </div>
            );
          })}
          <Button variant="ghost" size="sm" className="self-start" onClick={() => setInputs([...inputs, { productId: '', qty: '' }])}><Plus className="size-4" aria-hidden />{t('common.addRow')}</Button>
        </fieldset>

        <Checkbox label={t('production.abnormal')} checked={abnormal} onChange={(e) => setAbnormal(e.target.checked)} />
        {abnormal ? <Field label={t('production.reason')}>{(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field> : null}
        <FormError error={m.error} />
      </form>
    </Sheet>
  );
}
