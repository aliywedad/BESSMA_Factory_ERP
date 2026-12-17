import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, CheckCircle2, Cog, Receipt as ReceiptIcon } from 'lucide-react';
import { businessDate } from '@bessma/shared';
import { api, get, qs } from '../../lib/api';
import { pname, useAccounts, type MoneyAccount } from '../../lib/data';
import { fmtDate, fmtDateTime, fmtMoney } from '../../lib/format';
import { useSession } from '../../lib/session';
import { useFactoryScope } from '../../lib/factoryScope';
import { useListParams, useServerList } from '../../lib/useList';
import { ListSearchCard } from '../../components/ListSearchCard';
import { RecordList } from '../../components/RecordList';
import { Button } from '../../components/ui/button';
import { Chips } from '../../components/ui/chips';
import { Field, Input, Select } from '../../components/ui/field';
import { Metric, Section } from '../../components/ui/metric';
import { NumberInput } from '../../components/ui/qty';
import { Sheet } from '../../components/ui/sheet';
import { StatusLabel } from '../../components/ui/status';
import { ErrorState, SkeletonRows } from '../../components/ui/states';
import { FactoryField, FormError, SheetFooter, useDefaultFactory } from '../../components/FormBits';

type Tab = 'accounts' | 'pending' | 'expenses' | 'assets';

export function FinancePage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) || 'accounts';
  const [form, setForm] = useState<'handover' | 'expense' | 'asset' | null>(null);
  const manage = can('finance.manage');
  return (
    <div className="flex flex-col gap-3">
      {manage ? (
        <div className="grid grid-cols-3 gap-2">
          <Button variant="secondary" onClick={() => setForm('handover')}><ArrowDownToLine className="size-4" aria-hidden /><span className="truncate">{t('fin.handover')}</span></Button>
          <Button variant="secondary" onClick={() => setForm('expense')}><ReceiptIcon className="size-4" aria-hidden /><span className="truncate">{t('fin.expense')}</span></Button>
          <Button variant="secondary" onClick={() => setForm('asset')}><Cog className="size-4" aria-hidden /><span className="truncate">{t('fin.asset')}</span></Button>
        </div>
      ) : null}
      <Chips<Tab> label={t('nav.finance')} value={tab} onChange={(v) => setSp(v === 'accounts' ? {} : { tab: v }, { replace: true })}
        options={[{ value: 'accounts', label: t('fin.accounts') }, { value: 'pending', label: t('fin.pending') }, { value: 'expenses', label: t('fin.expenses') }, { value: 'assets', label: t('fin.assets') }]} />
      {tab === 'accounts' ? <Accounts /> : tab === 'pending' ? <Pending /> : tab === 'expenses' ? <Expenses /> : <Assets />}
      {form === 'handover' ? <HandoverForm onClose={() => setForm(null)} /> : null}
      {form === 'expense' ? <ExpenseForm onClose={() => setForm(null)} /> : null}
      {form === 'asset' ? <AssetForm onClose={() => setForm(null)} /> : null}
    </div>
  );
}

function Accounts() {
  const { t } = useTranslation();
  const q = useAccounts();
  const [open, setOpen] = useState<MoneyAccount | null>(null);
  if (q.isPending) return <SkeletonRows />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const kinds = ['CASHBOX', 'WALLET', 'BANK', 'DRIVER_CUSTODY'] as const;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Metric label={t('dash.walletPending')} value={fmtMoney(q.data.summary.walletPending!)} tone={Number(q.data.summary.walletPending) ? 'warning' : undefined} />
        <Metric label={t('dash.receivables')} value={fmtMoney(q.data.summary.receivables!)} />
        <Metric label={t('dash.payables')} value={fmtMoney(q.data.summary.payables!)} />
        <Metric label={t('shops.credit')} value={fmtMoney(q.data.summary.shopCredits!)} />
      </div>
      {kinds.map((k) => {
        const rows = q.data.items.filter((a) => a.kind === k);
        if (!rows.length) return null;
        return (
          <Section key={k} title={t(`fin.${k}`)}>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {rows.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => setOpen(a)} className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-card)] border border-line bg-surface p-3 text-start hover:border-primary">
                    <span className="min-w-0 truncate">{pname(a)}</span>
                    <span className="num font-semibold">{fmtMoney(a.balance)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        );
      })}
      {open ? <Statement account={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function Statement({ account, onClose }: { account: MoneyAccount; onClose: () => void }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const q = useQuery({ queryKey: ['/accounts', account.id, 'statement', all], queryFn: () => get<{ opening: string; closing: string; items: { id: string; businessDate: string; memo: string | null; in: string; out: string; balance: string }[] }>(`/accounts/${account.id}/statement${qs({ all: all ? 1 : null })}`) });
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={`${t('fin.statement')} · ${pname(account)}`}>
      <div className="flex flex-col gap-3">
        <Chips label={t('range.label')} value={all ? 'all' : 'h24'} onChange={(v) => setAll(v === 'all')} options={[{ value: 'h24', label: t('range.h24') }, { value: 'all', label: t('range.all') }]} />
        {q.isPending ? <SkeletonRows /> : q.isError ? <ErrorState error={q.error} /> : (
          <table className="num w-full text-sm">
            <thead className="text-xs text-muted"><tr><th className="py-1 text-start font-medium">{t('common.date')}</th><th className="py-1 text-end font-medium">{t('fin.in')}</th><th className="py-1 text-end font-medium">{t('fin.out')}</th><th className="py-1 text-end font-medium">{t('fin.closing')}</th></tr></thead>
            <tbody>
              <tr className="border-t border-line text-muted"><td className="py-1.5">{t('fin.opening')}</td><td /><td /><td className="py-1.5 text-end">{fmtMoney(q.data.opening)}</td></tr>
              {q.data.items.map((r) => (
                <tr key={r.id} className="border-t border-line">
                  <td className="py-1.5">{fmtDate(r.businessDate)}<div dir="ltr" className="text-start text-xs text-muted">{r.memo}</div></td>
                  <td className="py-1.5 text-end text-success">{Number(r.in) ? fmtMoney(r.in) : ''}</td>
                  <td className="py-1.5 text-end text-danger">{Number(r.out) ? fmtMoney(r.out) : ''}</td>
                  <td className="py-1.5 text-end font-medium">{fmtMoney(r.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Sheet>
  );
}

interface PayRow { id: string; number: string; amount: string; status: string; reference: string | null; postedAt: string; shop: string; accountAr: string; accountFr: string; driver: string | null }

function Pending() {
  const { t, i18n } = useTranslation();
  const { can } = useSession();
  const { factoryId } = useFactoryScope();
  const qc = useQueryClient();
  const list = useListParams();
  const res = useServerList<PayRow>('/payments', { status: 'PENDING', q: list.q, factoryId, limit: 50 });
  const verify = useMutation({ mutationFn: (id: string) => api('POST', `/payments/${id}/verify`), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['/payments'] }); void qc.invalidateQueries({ queryKey: ['/accounts'] }); } });
  const acc = (r: PayRow) => (i18n.language === 'ar' ? r.accountAr : r.accountFr);
  return (
    <div className="flex flex-col gap-3">
      <ListSearchCard list={list} total={res.status === 'success' ? res.items.length : undefined} more={res.hasNextPage} />
      <FormError error={verify.error} />
      <RecordList
        items={res.items} rowKey={(r) => r.id} status={res.status} error={res.error} refetch={() => void res.refetch()}
        hasNextPage={res.hasNextPage} fetchingNext={res.isFetchingNextPage} fetchNext={() => void res.fetchNextPage()}
        title={(r) => `${r.shop} · ${fmtMoney(r.amount)}`}
        meta={(r) => `${acc(r)} · ${r.reference ?? '—'} · ${fmtDateTime(r.postedAt)}`}
        badge={() => <StatusLabel tone="warning">{t('fin.PENDING')}</StatusLabel>}
        details={(r) => [{ label: t('fleet.driver'), value: r.driver ?? '—' }, { label: t('common.number'), value: <span dir="ltr">{r.number}</span> }]}
        actions={can('finance.manage') ? (r) => <Button size="sm" loading={verify.isPending && verify.variables === r.id} onClick={() => verify.mutate(r.id)}><CheckCircle2 className="size-4" aria-hidden />{t('fin.verify')}</Button> : undefined}
        columns={[
          { key: 's', header: t('nav.shops'), cell: (r) => r.shop },
          { key: 'a', header: t('common.account'), cell: (r) => acc(r) },
          { key: 'r', header: t('common.reference'), cell: (r) => <span dir="ltr" className="num">{r.reference ?? '—'}</span> },
          { key: 'd', header: t('fleet.driver'), cell: (r) => r.driver ?? '—' },
          { key: 't', header: t('common.date'), cell: (r) => <span className="num">{fmtDateTime(r.postedAt)}</span> },
          { key: 'm', header: t('common.amount'), cell: (r) => <span className="num font-medium">{fmtMoney(r.amount)}</span>, className: 'text-end' },
        ]}
      />
    </div>
  );
}

interface ExpRow { id: string; number: string; amount: string; payee: string | null; reference: string | null; notes: string | null; businessDate: string; categoryAr: string; categoryFr: string; accountAr: string; accountFr: string }

function Expenses() {
  const { t, i18n } = useTranslation();
  const { factoryId } = useFactoryScope();
  const list = useListParams();
  const res = useServerList<ExpRow>('/expenses', { q: list.q, from: list.from, to: list.to, all: list.all ? 1 : null, factoryId, limit: 30 });
  const ar = i18n.language === 'ar';
  return (
    <div className="flex flex-col gap-3">
      <ListSearchCard list={list} dates range={res.range} total={res.status === 'success' ? res.items.length : undefined} more={res.hasNextPage} />
      <RecordList
        items={res.items} rowKey={(r) => r.id} status={res.status} error={res.error} refetch={() => void res.refetch()}
        hasNextPage={res.hasNextPage} fetchingNext={res.isFetchingNextPage} fetchNext={() => void res.fetchNextPage()}
        title={(r) => `${ar ? r.categoryAr : r.categoryFr} · ${fmtMoney(r.amount)}`}
        meta={(r) => `${ar ? r.accountAr : r.accountFr} · ${fmtDate(r.businessDate)}`}
        details={(r) => [{ label: t('fin.payee'), value: r.payee ?? '—' }, { label: t('common.reference'), value: r.reference ?? '—' }, { label: t('common.notes'), value: r.notes ?? '—' }, { label: t('common.number'), value: <span dir="ltr">{r.number}</span> }]}
        columns={[
          { key: 'd', header: t('common.date'), cell: (r) => <span className="num">{fmtDate(r.businessDate)}</span> },
          { key: 'c', header: t('fin.category'), cell: (r) => (ar ? r.categoryAr : r.categoryFr) },
          { key: 'a', header: t('common.account'), cell: (r) => (ar ? r.accountAr : r.accountFr) },
          { key: 'p', header: t('fin.payee'), cell: (r) => r.payee ?? '—' },
          { key: 'm', header: t('common.amount'), cell: (r) => <span className="num font-medium">{fmtMoney(r.amount)}</span>, className: 'text-end' },
        ]}
      />
    </div>
  );
}

function Assets() {
  const { t } = useTranslation();
  const { factoryId } = useFactoryScope();
  const q = useQuery({ queryKey: ['/assets', factoryId], queryFn: () => get<{ items: { id: string; number: string; name: string; serial: string | null; supplier_name: string | null; cost: string; purchase_date: string; status: string }[] }>(`/assets${qs({ factoryId })}`).then((r) => r.items) });
  return (
    <RecordList
      items={q.data ?? []} rowKey={(r) => r.id} status={q.status} error={q.error} refetch={() => void q.refetch()}
      title={(r) => r.name} meta={(r) => `${fmtMoney(r.cost)} · ${fmtDate(r.purchase_date)}`}
      details={(r) => [{ label: t('fin.serial'), value: r.serial ?? '—' }, { label: t('common.supplier'), value: r.supplier_name ?? '—' }, { label: t('common.number'), value: <span dir="ltr">{r.number}</span> }]}
      columns={[
        { key: 'n', header: t('fin.name'), cell: (r) => r.name },
        { key: 'd', header: t('common.date'), cell: (r) => <span className="num">{fmtDate(r.purchase_date)}</span> },
        { key: 's', header: t('fin.serial'), cell: (r) => r.serial ?? '—' },
        { key: 'c', header: t('common.cost'), cell: (r) => <span className="num">{fmtMoney(r.cost)}</span>, className: 'text-end' },
      ]}
    />
  );
}

/** Accounts that can pay for something in a factory: its cash box first, then bank and wallets. */
const PAY_ORDER = { CASHBOX: 0, BANK: 1, WALLET: 2, DRIVER_CUSTODY: 3 } as const;
function payAccounts(items: MoneyAccount[] | undefined, factoryId: string) {
  return (items ?? []).filter((a) => a.kind !== 'DRIVER_CUSTODY' && (!a.factoryId || a.factoryId === factoryId)).sort((x, y) => PAY_ORDER[x.kind] - PAY_ORDER[y.kind]);
}

function useInvalidateFinance() {
  const qc = useQueryClient();
  return () => ['/accounts', '/expenses', '/assets', '/dashboard'].forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
}

function HandoverForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const accs = useAccounts();
  const done = useInvalidateFinance();
  const custody = accs.data?.items.filter((a) => a.kind === 'DRIVER_CUSTODY') ?? [];
  const boxes = accs.data?.items.filter((a) => a.kind === 'CASHBOX') ?? [];
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const src = custody.find((a) => a.id === from) ?? custody.find((a) => Number(a.balance) > 0) ?? custody[0];
  const dst = to || boxes[0]?.id || '';
  const amt = amount || (src ? String(Number(src.balance)) : '');
  const m = useMutation({ mutationFn: () => api('POST', '/cash-handovers', { driverId: src!.driverId, toAccountId: dst, amount: amt }), onSuccess: () => { done(); onClose(); } });
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate(); };
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t('fin.handover')} footer={<SheetFooter onCancel={onClose} form="ho-form" loading={m.isPending} disabled={!src || !(Number(amt) > 0) || Number(amt) > Number(src?.balance ?? 0)} label={t('common.confirm')} />}>
      <form id="ho-form" onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <Field label={t('fleet.driver')}>{(id) => (
          <Select id={id} value={src?.id ?? ''} onChange={(e) => { setFrom(e.target.value); setAmount(''); }}>
            {custody.map((a) => <option key={a.id} value={a.id}>{a.driverName} · {fmtMoney(a.balance)}</option>)}
          </Select>)}
        </Field>
        <Field label={t('fin.to')}>{(id) => (
          <Select id={id} value={dst} onChange={(e) => setTo(e.target.value)}>
            {boxes.map((a) => <option key={a.id} value={a.id}>{pname(a)}</option>)}
          </Select>)}
        </Field>
        <Field label={t('common.amount')}>{(id) => <NumberInput id={id} value={amt} max={Number(src?.balance ?? 0)} onChange={setAmount} />}</Field>
        <FormError error={m.error} />
      </form>
    </Sheet>
  );
}

function ExpenseForm({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const accs = useAccounts();
  const done = useInvalidateFinance();
  const cats = useQuery({ queryKey: ['/expense-categories'], queryFn: () => get<{ items: { id: string; nameAr: string; nameFr: string }[] }>('/expense-categories').then((r) => r.items) });
  const [factoryId, setFactoryId] = useState(useDefaultFactory());
  const [f, setF] = useState({ categoryId: '', amount: '', accountId: '', payee: '', reference: '', notes: '', businessDate: businessDate() });
  const pay = payAccounts(accs.data?.items, factoryId);
  const cat = f.categoryId || cats.data?.[0]?.id || '';
  const acc = f.accountId || pay[0]?.id || '';
  const m = useMutation({ mutationFn: () => api('POST', '/expenses', { ...f, factoryId, categoryId: cat, accountId: acc }), onSuccess: () => { done(); onClose(); } });
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate(); };
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t('fin.expense')} footer={<SheetFooter onCancel={onClose} form="exp-form" loading={m.isPending} disabled={!(Number(f.amount) > 0)} />}>
      <form id="exp-form" onSubmit={submit} className="grid grid-cols-2 gap-3" noValidate>
        <FactoryField value={factoryId} onChange={setFactoryId} />
        <Field label={t('fin.category')}>{(id) => <Select id={id} value={cat} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>{cats.data?.map((c) => <option key={c.id} value={c.id}>{i18n.language === 'ar' ? c.nameAr : c.nameFr}</option>)}</Select>}</Field>
        <Field label={t('common.amount')}>{(id) => <NumberInput id={id} value={f.amount} onChange={(v) => setF({ ...f, amount: v })} />}</Field>
        <Field label={t('fin.from')}>{(id) => <Select id={id} value={acc} onChange={(e) => setF({ ...f, accountId: e.target.value })}>{pay.map((a) => <option key={a.id} value={a.id}>{pname(a)} · {fmtMoney(a.balance)}</option>)}</Select>}</Field>
        <Field label={t('common.date')}>{(id) => <Input id={id} type="date" dir="ltr" className="num" max={businessDate()} value={f.businessDate} onChange={(e) => setF({ ...f, businessDate: e.target.value })} />}</Field>
        <Field label={t('fin.payee')}>{(id) => <Input id={id} value={f.payee} onChange={(e) => setF({ ...f, payee: e.target.value })} />}</Field>
        <Field label={t('common.reference')}>{(id) => <Input id={id} dir="ltr" className="text-start" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />}</Field>
        <Field label={t('common.notes')} className="col-span-2">{(id) => <Input id={id} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />}</Field>
        <div className="col-span-2"><FormError error={m.error} /></div>
      </form>
    </Sheet>
  );
}

function AssetForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const accs = useAccounts();
  const done = useInvalidateFinance();
  const [factoryId, setFactoryId] = useState(useDefaultFactory());
  const [f, setF] = useState({ name: '', cost: '', accountId: '', serial: '', supplierName: '', purchaseDate: businessDate() });
  const pay = payAccounts(accs.data?.items, factoryId);
  const acc = f.accountId || pay[0]?.id || '';
  const m = useMutation({ mutationFn: () => api('POST', '/assets', { ...f, factoryId, accountId: acc }), onSuccess: () => { done(); onClose(); } });
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate(); };
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t('fin.asset')} footer={<SheetFooter onCancel={onClose} form="asset-form" loading={m.isPending} disabled={!f.name.trim() || !(Number(f.cost) > 0)} />}>
      <form id="asset-form" onSubmit={submit} className="grid grid-cols-2 gap-3" noValidate>
        <FactoryField value={factoryId} onChange={setFactoryId} />
        <Field label={t('fin.name')} className="col-span-2">{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label={t('common.cost')}>{(id) => <NumberInput id={id} value={f.cost} onChange={(v) => setF({ ...f, cost: v })} />}</Field>
        <Field label={t('fin.from')}>{(id) => <Select id={id} value={acc} onChange={(e) => setF({ ...f, accountId: e.target.value })}>{pay.map((a) => <option key={a.id} value={a.id}>{pname(a)} · {fmtMoney(a.balance)}</option>)}</Select>}</Field>
        <Field label={t('common.date')}>{(id) => <Input id={id} type="date" dir="ltr" className="num" max={businessDate()} value={f.purchaseDate} onChange={(e) => setF({ ...f, purchaseDate: e.target.value })} />}</Field>
        <Field label={t('fin.serial')}>{(id) => <Input id={id} dir="ltr" className="text-start" value={f.serial} onChange={(e) => setF({ ...f, serial: e.target.value })} />}</Field>
        <Field label={t('common.supplier')} className="col-span-2">{(id) => <Input id={id} value={f.supplierName} onChange={(e) => setF({ ...f, supplierName: e.target.value })} />}</Field>
        <div className="col-span-2"><FormError error={m.error} /></div>
      </form>
    </Sheet>
  );
}
