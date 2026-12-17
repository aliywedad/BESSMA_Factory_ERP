import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Boxes, ChevronLeft, ChevronRight, HandCoins, Phone, Store, Truck } from 'lucide-react';
import { get } from '../../lib/api';
import { useSession } from '../../lib/session';
import { fmtMoney, fmtQty, fmtDate } from '../../lib/format';
import { Metric, Section } from '../../components/ui/metric';
import { StatusLabel } from '../../components/ui/status';
import { ErrorState, SkeletonRows } from '../../components/ui/states';

export interface DriverHomeData {
  lorry: { id: string; code: string; plate: string | null } | null;
  session: { id: string; number: string; businessDate: string } | null;
  stock: { kind: 'stock' | 'returns'; productId: string; nameAr: string; nameFr: string; lotId: string; lot: string; expiresOn: string | null; qty: string; price: string | null }[];
  unitsOnLorry: string;
  returnsAboard: string;
  cashHeld: string;
  pendingVerification: string;
  visits: { overdue: number; today: number; due: { id: string; label: string; phone: string | null; nextVisitOn: string; overdue: boolean }[] };
}

export const useDriverHome = () => useQuery({ queryKey: ['/driver/home'], queryFn: () => get<DriverHomeData>('/driver/home'), refetchInterval: 60_000 });

export function DriverHome() {
  const { t, i18n } = useTranslation();
  const { me } = useSession();
  const q = useDriverHome();
  const Chevron = i18n.dir() === 'rtl' ? ChevronLeft : ChevronRight;
  if (q.isPending) return <SkeletonRows rows={4} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const tiles = [
    { to: '/deliver', icon: Truck, label: t('driver.newDelivery') },
    { to: '/visits', icon: HandCoins, label: t('driver.collect') },
    { to: '/stock', icon: Boxes, label: t('driver.myStock') },
    { to: '/shops', icon: Store, label: t('driver.myShops') },
  ];
  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="font-semibold">{t('driver.hello', { name: me?.fullName.split(' ')[0] })}</p>
          {d.lorry ? (
            <span className="inline-flex items-center gap-1.5 text-sm text-muted">
              <Truck className="size-4" aria-hidden />
              {d.lorry.code}
              {d.lorry.plate ? <span dir="ltr" className="num">· {d.lorry.plate}</span> : null}
            </span>
          ) : null}
        </div>
        {!d.lorry ? <p className="mt-2 text-sm text-warning">{t('driver.noLorry')}</p> : !d.session ? (
          <p className="mt-2 flex items-center gap-2 rounded-[var(--radius-input)] bg-warning-pale px-3 py-2 text-sm text-warning">
            <AlertTriangle className="size-4 shrink-0" aria-hidden />
            {t('driver.noSession')}
          </p>
        ) : (
          <p className="num mt-1 text-sm text-muted">
            <bdi dir="ltr">{d.session.number}</bdi> · <bdi>{fmtDate(d.session.businessDate)}</bdi>
          </p>
        )}
      </section>

      <div className="grid grid-cols-2 gap-2">
        <Metric label={t('driver.unitsOnLorry')} value={fmtQty(d.unitsOnLorry)} sub={Number(d.returnsAboard) > 0 ? `${t('driver.returnsAboard')}: ${fmtQty(d.returnsAboard)}` : undefined} to="/stock" />
        <Metric label={t('driver.cashHeld')} value={fmtMoney(d.cashHeld)} sub={Number(d.pendingVerification) > 0 ? `${t('driver.pending')}: ${fmtMoney(d.pendingVerification)}` : undefined} />
        <Metric label={t('driver.visitsDue')} value={d.visits.today} to="/visits" />
        <Metric label={t('driver.overdue')} value={d.visits.overdue} tone={d.visits.overdue ? 'danger' : undefined} to="/visits" />
      </div>

      <ul className="grid grid-cols-2 gap-2">
        {tiles.map((x) => (
          <li key={x.to}>
            <Link to={x.to} className="flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-[var(--radius-card)] border border-line bg-surface px-2 text-center font-medium hover:border-primary active:bg-primary-pale">
              <x.icon className="size-6 text-primary" aria-hidden strokeWidth={1.75} />
              {x.label}
            </Link>
          </li>
        ))}
      </ul>

      {d.visits.due.length ? (
        <Section title={t('driver.todayVisits')}>
          <ul className="flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
            {d.visits.due.map((s) => (
              <li key={s.id} className="flex items-center gap-2 ps-3">
                <Link to={`/shops/${s.id}`} className="flex min-h-14 min-w-0 flex-1 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium">{s.label}</span>
                  {s.overdue ? <StatusLabel tone="danger">{t('shops.overdue')}</StatusLabel> : <StatusLabel tone="info">{t('shops.today')}</StatusLabel>}
                  <Chevron className="size-5 shrink-0 text-muted" aria-hidden />
                </Link>
                {s.phone ? (
                  <a href={`tel:${s.phone}`} className="tap flex items-center justify-center border-s border-line px-3 text-primary" aria-label={`${t('shops.call')} ${s.label}`}>
                    <Phone className="size-5" aria-hidden />
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}
