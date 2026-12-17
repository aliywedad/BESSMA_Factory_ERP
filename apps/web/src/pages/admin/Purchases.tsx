import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { businessDate } from '@bessma/shared';
import { api, get } from '../../lib/api';
import { pname, useAccounts, useProducts } from '../../lib/data';
import { fmtDate, fmtMoney } from '../../lib/format';
import { useSession } from '../../lib/session';
import { useFactoryScope } from '../../lib/factoryScope';
import { useListParams, useServerList } from '../../lib/useList';
import { ListSearchCard } from '../../components/ListSearchCard';
import { RecordList } from '../../components/RecordList';
import { Button } from '../../components/ui/button';
import { Chips } from '../../components/ui/chips';
import { Field, Input, Select } from '../../components/ui/field';
import { NumberInput } from '../../components/ui/qty';
import { Sheet } from '../../components/ui/sheet';
import { StatusLabel } from '../../components/ui/status';
import { FactoryField, FormError, SheetFooter, useDefaultFactory } from '../../components/FormBits';

interface Row { id: string; number: string; businessDate: string; reference: string | null; supplier: string | null; goodsValue: string; landedCosts: string; total: string; paid: string; due: string; lineCount: number; postedAt: string }

export function PurchasesPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const { factoryId } = useFactoryScope();
  const list = useListParams();
  const res = useServerList<Row>('/purchases', { q: list.q, from: list.from, to: list.to, all: list.all ? 1 : null, factoryId, limit: 30 });
  const [open, setOpen] = useState(false);
  const status = (r: Row) => (Number(r.due) === 0 ? <StatusLabel tone="success">{t('purchase.paidFull')}</StatusLabel> : Number(r.paid) > 0 ? <StatusLabel tone="warning">{t('purchase.partial')}</StatusLabel> : <StatusLabel tone="danger">{t('purchase.unpaid')}</StatusLabel>);
  return (
    <div className="flex flex-col gap-3">
      {can('purchasing.manage') ? <div className="flex justify-end"><Button onClick={() => setOpen(true)}><Plus className="size-5" aria-hidden />{t('purchase.new')}</Button></div> : null}
      <ListSearchCard list={list} dates range={res.range} total={res.status === 'success' ? res.items.length : undefined} more={res.hasNextPage} />
      <RecordList
        items={res.items} rowKey={(r) => r.id} status={res.status} error={res.error} refetch={() => void res.refetch()}
        hasNextPage={res.hasNextPage} fetchingNext={res.isFetchingNextPage} fetchNext={() => void res.fetchNextPage()}
        title={(r) => <span dir="ltr">{r.number}</span>}
        meta={(r) => `${r.supplier ?? '—'} · ${fmtDate(r.businessDate)}`}
        badge={status}
        details={(r) => [
          { label: t('purchase.goods'), value: fmtMoney(r.goodsValue) },
          { label: t('purchase.landed'), value: fmtMoney(r.landedCosts) },
          { label: t('common.total'), value: fmtMoney(r.total) },
          { label: t('purchase.paid'), value: fmtMoney(r.paid) },
          { label: t('purchase.due'), value: fmtMoney(r.due) },
          { label: t('common.reference'), value: r.reference ?? '—' },
        ]}
        columns={[
          { key: 'n', header: t('common.number'), cell: (r) => <span dir="ltr" className="num">{r.number}</span> },
          { key: 'd', header: t('common.date'), cell: (r) => <span className="num">{fmtDate(r.businessDate)}</span> },
          { key: 's', header: t('common.supplier'), cell: (r) => r.supplier ?? '—' },
          { key: 't', header: t('common.total'), cell: (r) => <span className="num">{fmtMoney(r.total)}</span>, className: 'text-end' },
          { key: 'p', header: t('purchase.paid'), cell: (r) => <span className="num">{fmtMoney(r.paid)}</span>, className: 'text-end' },
          { key: 'due', header: t('purchase.due'), cell: (r) => <span className="num">{fmtMoney(r.due)}</span>, className: 'text-end' },
          { key: 'st', header: t('common.status'), cell: status },
        ]}
      />
      {open ? <PurchaseForm onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

interface Line { productId: string; qty: string; unitId: string; unitPrice: string; lotCode: string; expiresOn: string }
const emptyLine: Line = { productId: '', qty: '', unitId: '', unitPrice: '', lotCode: '', expiresOn: '' };

function PurchaseForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useSession();
  const qc = useQueryClient();
  const [factoryId, setFactoryId] = useState(useDefaultFactory());
  const products = useProducts();
  const suppliers = useQuery({ queryKey: ['/suppliers'], queryFn: () => get<{ items: { id: string; name: string }[] }>('/suppliers?limit=100').then((r) => r.items) });
  const accounts = useAccounts(can('finance.manage'));
  const [supplierId, setSupplierId] = useState('');
  const [date, setDate] = useState(businessDate());
  const [reference, setReference] = useState('');
  const [lines, setLines] = useState<Line[]>([{ ...emptyLine }]);
  const [landed, setLanded] = useState('');
  const [basis, setBasis] = useState<'VALUE' | 'QTY'>('VALUE');
  const [pay, setPay] = useState<'unpaid' | 'full' | 'partial'>(can('finance.manage') ? 'full' : 'unpaid');
  const [accountId, setAccountId] = useState('');
  const [paidAmount, setPaidAmount] = useState('');

  const goods = lines.reduce((t, l) => t + Number(l.qty || 0) * Number(l.unitPrice || 0), 0);
  const total = goods + Number(landed || 0);
  // the factory's cashbox first, then corporate wallets/bank
  const order = { CASHBOX: 0, BANK: 1, WALLET: 2, DRIVER_CUSTODY: 3 } as const;
  const payAccounts = (accounts.data?.items.filter((a) => a.kind !== 'DRIVER_CUSTODY' && (!a.factoryId || a.factoryId === factoryId)) ?? []).sort((x, y) => order[x.kind] - order[y.kind]);
  const acc = accountId || payAccounts[0]?.id || '';
  const paid = pay === 'full' ? total : pay === 'partial' ? Number(paidAmount || 0) : 0;
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const m = useMutation({
    mutationFn: () =>
      api('POST', '/purchases', {
        factoryId, supplierId: supplierId || null, businessDate: date, reference: reference || null, landedCosts: landed || '0', landedBasis: basis,
        lines: lines.filter((l) => l.productId && Number(l.qty) > 0).map((l) => ({ productId: l.productId, qty: l.qty, unitId: l.unitId || products.data?.find((p) => p.id === l.productId)?.baseUnitId, unitPrice: l.unitPrice || '0', lotCode: l.lotCode || null, expiresOn: l.expiresOn || null })),
        payment: paid > 0 ? { accountId: acc, amount: paid.toFixed(2) } : null,
      }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['/purchases'] }); void qc.invalidateQueries({ queryKey: ['/accounts'] }); onClose(); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate(); };

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t('purchase.new')} footer={<SheetFooter onCancel={onClose} form="purchase-form" loading={m.isPending} disabled={!lines.some((l) => l.productId && Number(l.qty) > 0)} label={`${t('common.save')} · ${fmtMoney(total)}`} />}>
      <form id="purchase-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <div className="grid grid-cols-2 gap-3">
          <FactoryField value={factoryId} onChange={setFactoryId} />
          <Field label={t('common.date')}>{(id) => <Input id={id} type="date" dir="ltr" className="num" max={businessDate()} value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
          <Field label={t('common.supplier')}>{(id) => (
            <Select id={id} value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">—</option>
              {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>)}
          </Field>
          <Field label={t('common.reference')}>{(id) => <Input id={id} dir="ltr" className="text-start" value={reference} onChange={(e) => setReference(e.target.value)} />}</Field>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t('purchase.lines')}</legend>
          {lines.map((l, i) => {
            const p = products.data?.find((x) => x.id === l.productId);
            const units = p ? [{ unitId: p.baseUnitId, code: p.baseUnit }, ...p.units] : [];
            return (
              <div key={i} className="grid grid-cols-2 gap-2 rounded-[var(--radius-card)] border border-line p-2 sm:grid-cols-6">
                <Select aria-label={t('common.product')} className="col-span-2 sm:col-span-2" value={l.productId} onChange={(e) => setLine(i, { productId: e.target.value, unitId: '' })}>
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
                <label className="flex min-w-0 flex-col gap-0.5 text-xs text-muted">{t('common.price')}
                  <NumberInput label={t('common.price')} dp={8} value={l.unitPrice} onChange={(v) => setLine(i, { unitPrice: v })} />
                </label>
                <div className="flex items-end justify-between gap-1 pb-2">
                  <span className="num text-sm">{fmtMoney(Number(l.qty || 0) * Number(l.unitPrice || 0))}</span>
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
          <Button variant="ghost" size="sm" className="self-start" onClick={() => setLines([...lines, { ...emptyLine }])}><Plus className="size-4" aria-hidden />{t('common.addRow')}</Button>
        </fieldset>

        <div className="grid grid-cols-2 gap-3">
          <Field label={t('purchase.landed')}>{(id) => <NumberInput id={id} value={landed} onChange={setLanded} />}</Field>
          <Field label={t('purchase.basis')}>{(id) => (
            <Select id={id} value={basis} onChange={(e) => setBasis(e.target.value as 'VALUE' | 'QTY')}>
              <option value="VALUE">{t('purchase.byValue')}</option>
              <option value="QTY">{t('purchase.byQty')}</option>
            </Select>)}
          </Field>
        </div>

        {can('finance.manage') ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">{t('purchase.pay')}</legend>
            <Chips label={t('purchase.pay')} value={pay} onChange={setPay} options={[{ value: 'full', label: t('purchase.paidFull') }, { value: 'partial', label: t('purchase.partial') }, { value: 'unpaid', label: t('purchase.unpaid') }]} />
            {pay !== 'unpaid' ? (
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('common.account')} className={pay === 'partial' ? '' : 'col-span-2'}>{(id) => (
                  <Select id={id} value={acc} onChange={(e) => setAccountId(e.target.value)}>
                    {payAccounts.map((a) => <option key={a.id} value={a.id}>{pname(a)} · {fmtMoney(a.balance)}</option>)}
                  </Select>)}
                </Field>
                {pay === 'partial' ? <Field label={t('purchase.paid')}>{(id) => <NumberInput id={id} value={paidAmount} onChange={setPaidAmount} max={total} />}</Field> : null}
              </div>
            ) : null}
          </fieldset>
        ) : null}

        <dl className="num grid grid-cols-[1fr_auto] gap-1 rounded-[var(--radius-card)] bg-bg p-3 text-sm">
          <dt>{t('purchase.goods')}</dt><dd className="text-end">{fmtMoney(goods)}</dd>
          <dt>{t('purchase.landed')}</dt><dd className="text-end">{fmtMoney(landed || 0)}</dd>
          <dt className="font-semibold">{t('common.total')}</dt><dd className="text-end font-semibold">{fmtMoney(total)}</dd>
          <dt>{t('purchase.due')}</dt><dd className="text-end">{fmtMoney(total - paid)}</dd>
        </dl>
        <FormError error={m.error} />
      </form>
    </Sheet>
  );
}
