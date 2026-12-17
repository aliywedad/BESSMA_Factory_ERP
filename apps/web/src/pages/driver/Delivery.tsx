import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { addDays, businessDate } from '@bessma/shared';
import { api } from '../../lib/api';
import { pname, usePaymentMethods } from '../../lib/data';
import { useDraft } from '../../lib/draft';
import { errorText } from '../../lib/errors';
import { fmtDate, fmtMoney, fmtQty } from '../../lib/format';
import { useSession } from '../../lib/session';
import { uuid } from '../../lib/uuid';
import { Button } from '../../components/ui/button';
import { Chips } from '../../components/ui/chips';
import { Field, Input, Select } from '../../components/ui/field';
import { NumberInput } from '../../components/ui/qty';
import { Section } from '../../components/ui/metric';
import { EmptyState, ErrorState, SkeletonRows } from '../../components/ui/states';
import { Receipt } from '../../components/Receipt';
import { ShopPicker } from '../../components/ShopPicker';
import { StickyActions } from '../../components/StickyActions';
import { useDriverHome } from './Home';
import { useShopDetail } from '../ShopDetail';

type DType = 'CONSIGNMENT' | 'CREDIT' | 'DIRECT';
interface Pay { accountId: string; amount: string; reference: string }
interface Draft { type: DType; qty: Record<string, string>; price: Record<string, string>; nextVisitOn: string; payments: Pay[]; key: string }
interface Result { number: string; type: DType; potentialValue: string; invoice: { number: string; total: string } | null; nextVisitOn: string | null }

export function DeliveryPage() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const shopId = sp.get('shop');
  if (!shopId) {
    return (
      <Section title={t('common.pick')}>
        <ShopPicker onPick={(id) => setSp({ shop: id })} />
      </Section>
    );
  }
  return <DeliveryForm shopId={shopId} />;
}

function DeliveryForm({ shopId }: { shopId: string }) {
  const { t } = useTranslation();
  const { can } = useSession();
  const nav = useNavigate();
  const qc = useQueryClient();
  const home = useDriverHome();
  const shop = useShopDetail(shopId);
  const methods = usePaymentMethods();
  const interval = shop.data?.shop.visitIntervalDays ?? 7;
  const [d, setD, clearDraft] = useDraft<Draft>(`deliver:${shopId}`, { type: 'CONSIGNMENT', qty: {}, price: {}, nextVisitOn: addDays(businessDate(), interval), payments: [{ accountId: 'CASH', amount: '', reference: '' }], key: uuid() });
  const [step, setStep] = useState<'form' | 'review'>('form');
  const [done, setDone] = useState<Result | null>(null);

  // sellable lorry stock per product
  const products = useMemo(() => {
    const m = new Map<string, { productId: string; nameAr: string; nameFr: string; qty: number; price: string | null }>();
    for (const s of home.data?.stock.filter((x) => x.kind === 'stock') ?? []) {
      const e = m.get(s.productId) ?? { productId: s.productId, nameAr: s.nameAr, nameFr: s.nameFr, qty: 0, price: s.price };
      e.qty += Number(s.qty);
      m.set(s.productId, e);
    }
    return [...m.values()];
  }, [home.data]);

  const lines = products.filter((p) => Number(d.qty[p.productId] || 0) > 0).map((p) => {
    const price = d.price[p.productId] || p.price || '0';
    return { ...p, q: Number(d.qty[p.productId]), price, amount: Number(d.qty[p.productId]) * Number(price) };
  });
  const total = lines.reduce((t, l) => t + l.amount, 0);
  const over = lines.some((l) => l.q > l.qty);
  const paid = d.payments.reduce((t, p) => t + Number(p.amount || 0), 0);
  const payOk = d.type !== 'DIRECT' || (paid <= total + 1e-9 && (can('credit_sale') || Math.abs(paid - total) < 0.005));

  const post = useMutation({
    mutationFn: () =>
      api<Result>('POST', '/deliveries', {
        shopId, type: d.type,
        lines: lines.map((l) => ({ productId: l.productId, qty: String(l.q), ...(d.price[l.productId] ? { unitPrice: d.price[l.productId] } : {}) })),
        nextVisitOn: d.type === 'DIRECT' ? undefined : d.nextVisitOn,
        payments: d.type === 'DIRECT' ? d.payments.filter((p) => Number(p.amount) > 0).map((p) => ({ accountId: p.accountId, amount: p.amount, reference: p.reference || null })) : [],
      }, { idempotencyKey: d.key }),
    onSuccess: (r) => {
      clearDraft();
      setDone(r);
      void qc.invalidateQueries({ queryKey: ['/driver/home'] });
      void qc.invalidateQueries({ queryKey: ['/shops'] });
    },
  });

  if (home.isPending || shop.isPending) return <SkeletonRows rows={4} />;
  if (home.isError || shop.isError) return <ErrorState error={home.error ?? shop.error} onRetry={() => { void home.refetch(); void shop.refetch(); }} />;
  const label = shop.data.shop.label;

  if (done) {
    return (
      <Receipt
        title={t('delivery.posted', { number: done.number })}
        lines={[
          { label: t('nav.shops'), value: label },
          { label: t('delivery.type'), value: t(`delivery.${done.type}`) },
          { label: t('delivery.total'), value: fmtMoney(done.invoice?.total ?? done.potentialValue) },
          ...(done.nextVisitOn ? [{ label: t('shops.nextVisit'), value: fmtDate(done.nextVisitOn) }] : []),
        ]}
        actions={
          <>
            <Button onClick={() => nav(`/shops/${shopId}`)}>{label}</Button>
            <Button variant="secondary" onClick={() => nav('/deliver')}>{t('driver.newDelivery')}</Button>
            <Link to="/" className="tap inline-flex items-center justify-center text-primary">{t('nav.home')}</Link>
          </>
        }
      />
    );
  }

  if (!home.data.session) return <EmptyState text={t('driver.noSession')} />;
  if (!products.length) return <EmptyState text={t('delivery.noStock')} />;

  const types: { value: DType; label: string }[] = [
    { value: 'CONSIGNMENT', label: t('delivery.CONSIGNMENT') },
    ...(can('credit_sale') ? [{ value: 'CREDIT' as DType, label: t('delivery.CREDIT') }] : []),
    { value: 'DIRECT', label: t('delivery.DIRECT') },
  ];

  if (step === 'review') {
    return (
      <div className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{label} · {t(`delivery.${d.type}`)}</h2>
        <ul className="flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
          {lines.map((l) => (
            <li key={l.productId} className="num flex items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0 truncate">{pname(l)}</span>
              <span className="text-end text-sm">{fmtQty(l.q)} × {fmtMoney(l.price)}<span className="block font-semibold">{fmtMoney(l.amount)}</span></span>
            </li>
          ))}
          <li className="num flex justify-between px-3 py-2 font-semibold"><span>{t('common.total')}</span><span>{fmtMoney(total)}</span></li>
        </ul>
        {d.type === 'DIRECT' ? (
          <ul className="num rounded-[var(--radius-card)] border border-line bg-surface px-3 py-2 text-sm">
            {d.payments.filter((p) => Number(p.amount) > 0).map((p, i) => (
              <li key={i} className="flex justify-between">
                <span>{methods.data?.find((m) => m.id === p.accountId) ? pname(methods.data.find((m) => m.id === p.accountId)!) : p.accountId}</span>
                <span>{fmtMoney(p.amount)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{t('shops.nextVisit')}: <span className="num font-medium text-ink">{fmtDate(d.nextVisitOn)}</span></p>
        )}
        {post.error ? <p role="alert" className="rounded-[var(--radius-input)] bg-danger-pale px-3 py-2 text-sm text-danger">{errorText(t, post.error)}</p> : null}
        <StickyActions>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setStep('form')}>{t('common.back')}</Button>
            <Button className="flex-[2]" loading={post.isPending} onClick={() => post.mutate()}>{t('common.confirm')}</Button>
          </div>
        </StickyActions>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="truncate text-lg font-semibold">{label}</h2>
        <Link to="/deliver" className="tap inline-flex items-center text-sm text-primary">{t('common.pick')}</Link>
      </div>
      <Chips<DType> label={t('delivery.type')} value={d.type} onChange={(v) => setD({ ...d, type: v })} options={types} />

      <ul className="flex flex-col gap-2">
        {products.map((p) => {
          const v = d.qty[p.productId] ?? '';
          const bad = Number(v || 0) > p.qty;
          return (
            <li key={p.productId} className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-medium">{pname(p)}</span>
                <span className={bad ? 'num text-sm text-danger' : 'num text-sm text-muted'}>{t('delivery.max', { qty: fmtQty(p.qty) })}</span>
              </div>
              <div className="grid grid-cols-[1fr_auto] items-center gap-2">
                <NumberInput stepper dp={0} label={pname(p)} value={v} max={p.qty} onChange={(x) => setD({ ...d, qty: { ...d.qty, [p.productId]: x } })} />
                {can('price_override') ? (
                  <div className="w-24">
                    <NumberInput label={t('common.price')} value={d.price[p.productId] ?? p.price ?? ''} onChange={(x) => setD({ ...d, price: { ...d.price, [p.productId]: x } })} />
                  </div>
                ) : (
                  <span className="num w-20 text-end text-sm text-muted">{fmtMoney(p.price ?? 0)}</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {d.type === 'DIRECT' ? (
        <PaymentRows payments={d.payments} onChange={(payments) => setD({ ...d, payments })} />
      ) : (
        <Field label={t('shops.nextVisit')}>
          {(id) => <Input id={id} type="date" dir="ltr" className="num" min={businessDate()} value={d.nextVisitOn} onChange={(e) => setD({ ...d, nextVisitOn: e.target.value })} />}
        </Field>
      )}

      <StickyActions>
        <div className="num flex justify-between text-sm">
          <span className="text-muted">{t('common.total')}</span>
          <span className="font-semibold">{fmtMoney(total)}</span>
        </div>
        <Button disabled={!lines.length || over || !payOk} onClick={() => setStep('review')}>{t('common.review')}</Button>
      </StickyActions>
    </div>
  );
}

/** Split collection rows: cash goes to the driver's custody, wallets/bank wait for verification. */
export function PaymentRows({ payments, onChange }: { payments: Pay[]; onChange: (p: Pay[]) => void }) {
  const { t } = useTranslation();
  const methods = usePaymentMethods();
  const set = (i: number, patch: Partial<Pay>) => onChange(payments.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <Section
      title={t('visit.payments')}
      action={payments.length < 4 ? <Button size="sm" variant="ghost" onClick={() => onChange([...payments, { accountId: methods.data?.find((m) => !payments.some((p) => p.accountId === m.id))?.id ?? 'CASH', amount: '', reference: '' }])}>{t('visit.addMethod')}</Button> : null}
    >
      {payments.map((p, i) => (
        <div key={i} className="grid grid-cols-2 gap-2 rounded-[var(--radius-card)] border border-line bg-surface p-3">
          <Field label={t('visit.method')}>
            {(id) => (
              <Select id={id} value={p.accountId} onChange={(e) => set(i, { accountId: e.target.value, reference: e.target.value === 'CASH' ? '' : p.reference })}>
                {methods.data?.map((m) => <option key={m.id} value={m.id}>{pname(m)}</option>)}
              </Select>
            )}
          </Field>
          <Field label={t('common.amount')}>{(id) => <NumberInput id={id} value={p.amount} onChange={(v) => set(i, { amount: v })} />}</Field>
          {p.accountId !== 'CASH' ? (
            <Field label={`${t('common.reference')} (${t('common.optional')})`} className="col-span-2">
              {(id) => <Input id={id} dir="ltr" className="num text-start" value={p.reference} onChange={(e) => set(i, { reference: e.target.value })} />}
            </Field>
          ) : null}
          {payments.length > 1 ? (
            <Button size="sm" variant="ghost" className="col-span-2 justify-self-end text-danger" onClick={() => onChange(payments.filter((_, j) => j !== i))}>{t('common.remove')}</Button>
          ) : null}
        </div>
      ))}
      {payments.some((p) => p.accountId !== 'CASH' && Number(p.amount) > 0) ? <p className="text-xs text-muted">{t('visit.pendingNote')}</p> : null}
    </Section>
  );
}
