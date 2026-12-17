import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { addDays, businessDate } from '@bessma/shared';
import { api } from '../../lib/api';
import { pname, usePaymentMethods } from '../../lib/data';
import { useDraft } from '../../lib/draft';
import { errorText } from '../../lib/errors';
import { fmtDate, fmtMoney, fmtQty } from '../../lib/format';
import { uuid } from '../../lib/uuid';
import { cn } from '../../lib/cn';
import { Button } from '../../components/ui/button';
import { Field, Input } from '../../components/ui/field';
import { NumberInput } from '../../components/ui/qty';
import { Section } from '../../components/ui/metric';
import { ErrorState, SkeletonRows } from '../../components/ui/states';
import { Receipt } from '../../components/Receipt';
import { StickyActions } from '../../components/StickyActions';
import { useShopDetail } from '../ShopDetail';
import { PaymentRows } from './Delivery';

interface LineIn { sold: string; returned: string; damaged: string }
interface Draft { lines: Record<string, LineIn>; payments: { accountId: string; amount: string; reference: string }[]; nextVisitOn: string; notes: string; key: string }
interface Result { number: string; invoice: { number: string; total: string } | null; payments: { amount: string; status: string }[]; receivable: string; credit: string; consignedQty: string; nextVisitOn: string }

export function VisitPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const shop = useShopDetail(id);
  const methods = usePaymentMethods();
  const [d, setD, clearDraft] = useDraft<Draft>(`visit:${id}`, { lines: {}, payments: [{ accountId: 'CASH', amount: '', reference: '' }], nextVisitOn: '', notes: '', key: uuid() });
  const [step, setStep] = useState<'form' | 'review'>('form');
  const [done, setDone] = useState<Result | null>(null);

  // per product: what the shop holds, and its positions oldest first (same order the server allocates)
  const products = useMemo(() => {
    const m = new Map<string, { productId: string; nameAr: string; nameFr: string; held: number; positions: { remaining: number; price: number }[] }>();
    for (const p of shop.data?.positions ?? []) {
      const e = m.get(p.productId) ?? { productId: p.productId, nameAr: p.nameAr, nameFr: p.nameFr, held: 0, positions: [] };
      e.held += Number(p.remaining);
      e.positions.push({ remaining: Number(p.remaining), price: Number(p.unitPrice) });
      m.set(p.productId, e);
    }
    return [...m.values()];
  }, [shop.data]);

  const num = (v?: string) => Number(v || 0);
  const rows = products.map((p) => {
    const l = d.lines[p.productId] ?? { sold: '', returned: '', damaged: '' };
    const remaining = p.held - num(l.sold) - num(l.returned) - num(l.damaged);
    // sold value: oldest positions first at their captured prices
    let left = num(l.sold);
    let value = 0;
    for (const pos of p.positions) {
      const q = Math.min(left, pos.remaining);
      value += q * pos.price;
      left -= q;
    }
    return { ...p, l, remaining, value };
  });
  const soldValue = rows.reduce((t, r) => t + r.value, 0);
  const invalid = rows.some((r) => r.remaining < 0);
  const collected = d.payments.reduce((t, p) => t + num(p.amount), 0);
  const before = Number(shop.data?.receivable ?? 0) + soldValue;
  const after = before - collected;
  const anything = rows.some((r) => num(r.l.sold) + num(r.l.returned) + num(r.l.damaged) > 0) || collected > 0;
  const nextOn = d.nextVisitOn || addDays(businessDate(), shop.data?.shop.visitIntervalDays ?? 7);

  const post = useMutation({
    mutationFn: () =>
      api<Result>('POST', '/visits', {
        shopId: id,
        lines: rows.filter((r) => num(r.l.sold) + num(r.l.returned) + num(r.l.damaged) > 0).map((r) => ({ productId: r.productId, sold: r.l.sold || '0', returned: r.l.returned || '0', damaged: r.l.damaged || '0' })),
        payments: d.payments.filter((p) => num(p.amount) > 0).map((p) => ({ accountId: p.accountId, amount: p.amount, reference: p.reference || null })),
        nextVisitOn: nextOn,
        notes: d.notes || null,
      }, { idempotencyKey: d.key }),
    onSuccess: (r) => {
      clearDraft();
      setDone(r);
      void qc.invalidateQueries({ queryKey: ['/shops'] });
      void qc.invalidateQueries({ queryKey: ['/driver/home'] });
    },
  });

  if (shop.isPending) return <SkeletonRows rows={4} />;
  if (shop.isError) return <ErrorState error={shop.error} onRetry={() => void shop.refetch()} />;
  const label = shop.data.shop.label;
  const setLine = (pid: string, patch: Partial<LineIn>) => setD({ ...d, lines: { ...d.lines, [pid]: { ...(d.lines[pid] ?? { sold: '', returned: '', damaged: '' }), ...patch } } });
  const methodName = (accId: string) => {
    const m = methods.data?.find((x) => x.id === accId);
    return m ? pname(m) : '';
  };

  if (done) {
    const pending = done.payments.filter((p) => p.status === 'PENDING').reduce((t, p) => t + Number(p.amount), 0);
    return (
      <Receipt
        title={t('visit.posted', { number: done.number })}
        lines={[
          { label: t('nav.shops'), value: label },
          { label: t('visit.soldValue'), value: fmtMoney(done.invoice?.total ?? 0) },
          { label: t('visit.collected'), value: fmtMoney(done.payments.reduce((t, p) => t + Number(p.amount), 0)) },
          ...(pending ? [{ label: t('fin.PENDING'), value: fmtMoney(pending) }] : []),
          { label: t('shops.receivable'), value: fmtMoney(done.receivable) },
          ...(Number(done.credit) > 0 ? [{ label: t('shops.credit'), value: fmtMoney(done.credit) }] : []),
          { label: t('shops.consigned'), value: fmtQty(done.consignedQty) },
          { label: t('shops.nextVisit'), value: fmtDate(done.nextVisitOn) },
        ]}
        actions={
          <>
            <Button onClick={() => nav(`/deliver?shop=${id}`)}>{t('shops.newDelivery')}</Button>
            <Button variant="secondary" onClick={() => nav('/visits')}>{t('nav.visits')}</Button>
            <Link to="/" className="tap inline-flex items-center justify-center text-primary">{t('nav.home')}</Link>
          </>
        }
      />
    );
  }

  if (step === 'review') {
    return (
      <div className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{label}</h2>
        {rows.some((r) => num(r.l.sold) + num(r.l.returned) + num(r.l.damaged) > 0) ? (
          <div className="overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface">
            <table className="num w-full text-sm">
              <thead className="bg-bg text-xs text-muted">
                <tr>
                  <th className="px-2 py-1.5 text-start font-medium">{t('common.product')}</th>
                  <th className="px-2 py-1.5 font-medium">{t('visit.held')}</th>
                  <th className="px-2 py-1.5 font-medium">{t('visit.sold')}</th>
                  <th className="px-2 py-1.5 font-medium">{t('visit.returned')}</th>
                  <th className="px-2 py-1.5 font-medium">{t('visit.damaged')}</th>
                  <th className="px-2 py-1.5 font-medium">{t('visit.remaining')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.filter((r) => num(r.l.sold) + num(r.l.returned) + num(r.l.damaged) > 0).map((r) => (
                  <tr key={r.productId} className="border-t border-line text-center">
                    <td className="px-2 py-1.5 text-start">{pname(r)}</td>
                    <td>{fmtQty(r.held)}</td>
                    <td className="font-semibold">{fmtQty(num(r.l.sold))}</td>
                    <td>{fmtQty(num(r.l.returned))}</td>
                    <td>{fmtQty(num(r.l.damaged))}</td>
                    <td className="font-semibold">{fmtQty(r.remaining)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        <dl className="num grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 rounded-[var(--radius-card)] border border-line bg-surface p-3 text-sm">
          <dt className="text-muted">{t('visit.soldValue')}</dt><dd className="text-end font-medium">{fmtMoney(soldValue)}</dd>
          <dt className="text-muted">{t('visit.receivableBefore')}</dt><dd className="text-end font-medium">{fmtMoney(before)}</dd>
          {d.payments.filter((p) => num(p.amount) > 0).map((p, i) => (
            <div key={i} className="contents">
              <dt className="text-muted">{methodName(p.accountId)}{p.accountId === 'CASH' ? '' : ` · ${t('fin.PENDING')}`}</dt>
              <dd className="text-end font-medium">{fmtMoney(p.amount)}</dd>
            </div>
          ))}
          <dt className="font-semibold">{after >= 0 ? t('visit.receivableAfter') : t('shops.credit')}</dt><dd className="text-end font-semibold">{fmtMoney(Math.abs(after))}</dd>
          <dt className="text-muted">{t('shops.nextVisit')}</dt><dd className="text-end">{fmtDate(nextOn)}</dd>
        </dl>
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
        <span className="num text-sm text-muted">{t('shops.receivable')}: <span className={Number(shop.data.receivable) > 0 ? 'text-danger' : ''}>{fmtMoney(shop.data.receivable)}</span></span>
      </div>

      {rows.length ? (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.productId} className={cn('rounded-[var(--radius-card)] border bg-surface p-3', r.remaining < 0 ? 'border-danger' : 'border-line')}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-medium">{pname(r)}</span>
                <span className="num text-sm text-muted">{t('visit.held')}: <b className="text-ink">{fmtQty(r.held)}</b></span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['sold', 'returned', 'damaged'] as const).map((k) => (
                  <label key={k} className="flex min-w-0 flex-col gap-1 text-xs text-muted">
                    {t(`visit.${k}`)}
                    <NumberInput dp={0} label={`${pname(r)} ${t(`visit.${k}`)}`} value={r.l[k]} invalid={r.remaining < 0} onChange={(v) => setLine(r.productId, { [k]: v })} className="text-lg font-semibold" />
                  </label>
                ))}
              </div>
              <div className="num mt-2 flex justify-between text-sm">
                <span className={r.remaining < 0 ? 'text-danger' : 'text-muted'}>{r.remaining < 0 ? t('visit.tooMuch') : `${t('visit.remaining')}: ${fmtQty(r.remaining)}`}</span>
                {r.value > 0 ? <span className="font-medium">{fmtMoney(r.value)}</span> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-[var(--radius-input)] bg-bg px-3 py-2 text-sm text-muted">{t('visit.nothing')}</p>
      )}

      <PaymentRows payments={d.payments} onChange={(payments) => setD({ ...d, payments })} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('shops.nextVisit')}>
          {(fid) => <Input id={fid} type="date" dir="ltr" className="num" min={businessDate()} value={nextOn} onChange={(e) => setD({ ...d, nextVisitOn: e.target.value })} />}
        </Field>
        <Field label={`${t('common.notes')} (${t('common.optional')})`}>{(fid) => <Input id={fid} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} />}</Field>
      </div>

      <StickyActions>
        <div className="num flex justify-between text-sm">
          <span className="text-muted">{after >= 0 ? t('visit.receivableAfter') : t('shops.credit')}</span>
          <span className="font-semibold">{fmtMoney(Math.abs(after))}</span>
        </div>
        <Button disabled={invalid || !anything} onClick={() => setStep('review')}>{t('common.review')}</Button>
      </StickyActions>
    </div>
  );
}
