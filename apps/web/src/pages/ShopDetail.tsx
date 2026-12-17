import { Link, useLocation, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { HandCoins, Phone, Truck } from 'lucide-react';
import { get } from '../lib/api';
import { pname } from '../lib/data';
import { fmtDate, fmtMoney, fmtQty } from '../lib/format';
import { useSession } from '../lib/session';
import { Metric, Section } from '../components/ui/metric';
import { EmptyState, ErrorState, SkeletonRows } from '../components/ui/states';
import { StatusLabel } from '../components/ui/status';
import { VisitBadge } from './Shops';

export interface ShopDetailData {
  shop: { id: string; number: number; label: string; name: string | null; ownerName: string | null; phone: string | null; locationText: string | null; notes: string | null; nextVisitOn: string | null; visitIntervalDays: number };
  positions: { id: string; productId: string; factoryId: string; nameAr: string; nameFr: string; lot: string; expiresOn: string | null; unitPrice: string; remaining: string; delivery: string; deliveredOn: string }[];
  receivable: string;
  credit: string;
  openInvoices: { id: string; number: string; businessDate: string; total: string; due: string }[];
  recent: { kind: string; number: string; businessDate: string; amount: string; postedAt: string }[];
}

export const useShopDetail = (id: string) => useQuery({ queryKey: ['/shops', id], queryFn: () => get<ShopDetailData>(`/shops/${id}`) });

export function ShopDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { me } = useSession();
  const loc = useLocation() as { state?: { created?: string; duplicates?: string[] } };
  const q = useShopDetail(id);
  if (q.isPending) return <SkeletonRows rows={4} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const { shop, positions } = q.data;
  const driver = me?.role === 'DRIVER';
  const heldQty = positions.reduce((t, p) => t + Number(p.remaining), 0);
  const heldValue = positions.reduce((t, p) => t + Number(p.remaining) * Number(p.unitPrice), 0);
  // group positions by product for the overview
  const byProduct = Object.values(
    positions.reduce<Record<string, { name: string; qty: number; value: number }>>((acc, p) => {
      const k = p.productId;
      acc[k] ??= { name: pname(p), qty: 0, value: 0 };
      acc[k].qty += Number(p.remaining);
      acc[k].value += Number(p.remaining) * Number(p.unitPrice);
      return acc;
    }, {}),
  );

  return (
    <div className="flex flex-col gap-4">
      {loc.state?.created ? (
        <p role="status" className="rounded-[var(--radius-input)] bg-success-pale px-3 py-2 text-sm text-success">
          {t('shops.created', { label: loc.state.created })}
          {loc.state.duplicates?.length ? <span className="block text-warning">{t('shops.duplicate', { labels: loc.state.duplicates.join('، ') })}</span> : null}
        </p>
      ) : null}
      <section className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold">{shop.label}</h2>
            <p className="text-sm text-muted">{[shop.ownerName, shop.locationText].filter(Boolean).join(' · ')}</p>
            {shop.name ? <p className="num text-xs text-muted" dir="ltr">#{String(shop.number).padStart(4, '0')}</p> : null}
          </div>
          <div className="flex flex-col items-end gap-1">
            <VisitBadge s={{ nextVisitOn: shop.nextVisitOn, overdue: !!shop.nextVisitOn && shop.nextVisitOn < new Date().toISOString().slice(0, 10) }} />
            {shop.nextVisitOn ? <span className="num text-xs text-muted">{t('shops.nextVisit')}: {fmtDate(shop.nextVisitOn)}</span> : null}
          </div>
        </div>
        {shop.phone ? (
          <a href={`tel:${shop.phone}`} className="tap mt-2 inline-flex items-center gap-2 text-primary">
            <Phone className="size-4" aria-hidden />
            <span dir="ltr" className="num">{shop.phone}</span>
          </a>
        ) : null}
      </section>

      <div className="grid grid-cols-2 gap-2">
        <Metric label={t('shops.consigned')} value={fmtQty(heldQty)} sub={`${t('shops.potential')}: ${fmtMoney(heldValue)}`} />
        <Metric label={t('shops.receivable')} value={fmtMoney(q.data.receivable)} tone={Number(q.data.receivable) > 0 ? 'danger' : undefined} sub={Number(q.data.credit) > 0 ? `${t('shops.credit')}: ${fmtMoney(q.data.credit)}` : undefined} />
      </div>

      {driver ? (
        <div className="grid grid-cols-2 gap-2">
          <Link to={`/shops/${shop.id}/visit`} className="tap col-span-2 inline-flex items-center justify-center gap-2 rounded-[var(--radius-input)] bg-primary px-4 font-medium text-white">
            <HandCoins className="size-5" aria-hidden />
            {heldQty > 0 ? t('shops.startVisit') : t('shops.collect')}
          </Link>
          <Link to={`/deliver?shop=${shop.id}`} className="tap col-span-2 inline-flex items-center justify-center gap-2 rounded-[var(--radius-input)] border border-line bg-surface px-4 font-medium">
            <Truck className="size-5" aria-hidden />
            {t('shops.newDelivery')}
          </Link>
        </div>
      ) : null}

      <Section title={t('shops.consigned')}>
        {byProduct.length ? (
          <ul className="flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
            {byProduct.map((p) => (
              <li key={p.name} className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="truncate">{p.name}</span>
                <span className="num text-end">
                  <span className="font-semibold">{fmtQty(p.qty)}</span>
                  <span className="block text-xs text-muted">{fmtMoney(p.value)}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState text={t('visit.nothing')} />
        )}
      </Section>

      {q.data.openInvoices.length ? (
        <Section title={t('shops.openInvoices')}>
          <ul className="flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
            {q.data.openInvoices.map((i) => (
              <li key={i.id} className="num flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <span>
                  <span dir="ltr">{i.number}</span> · {fmtDate(i.businessDate)}
                </span>
                <span className="font-semibold text-danger">{fmtMoney(i.due)}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {q.data.recent.length ? (
        <Section title={t('shops.recent')}>
          <ul className="flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
            {q.data.recent.map((r) => {
              const [kind, status] = r.kind.split(':');
              return (
                <li key={r.number} className="num flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0 truncate">
                    {kind === 'DELIVERY' ? t('delivery.title') : kind === 'VISIT' ? t('visit.title') : t('visit.collected')} · {fmtDate(r.businessDate)}
                  </span>
                  <span className="flex items-center gap-2">
                    {status === 'PENDING' ? <StatusLabel tone="warning">{t('fin.PENDING')}</StatusLabel> : null}
                    <span className="font-medium">{fmtMoney(r.amount)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}
