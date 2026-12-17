import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CalendarClock, Clock, PackageMinus, Truck, Wallet } from 'lucide-react';
import { Link } from 'react-router';
import { get, qs } from '../../lib/api';
import { useFactoryScope } from '../../lib/factoryScope';
import { fmtDate, fmtMoney, fmtQty } from '../../lib/format';
import { useListParams } from '../../lib/useList';
import { useSession } from '../../lib/session';
import { ListSearchCard } from '../../components/ListSearchCard';
import { Metric, Section } from '../../components/ui/metric';
import { ErrorState, SkeletonRows } from '../../components/ui/states';
import { TrendChart, type TrendPoint } from '../../components/TrendChart';

interface Dash {
  range: { from: string | null; to: string | null; all: boolean };
  fromDate: string;
  toDate: string;
  period: Record<'revenue' | 'cogs' | 'grossProfit' | 'operatingExpenses' | 'inventoryLosses' | 'otherIncome' | 'operatingProfit' | 'collectionsVerified' | 'collectionsPending', string>;
  balances: Record<'cash' | 'wallets' | 'bank' | 'driverCustody' | 'financialTotal' | 'walletPending' | 'receivables' | 'payables' | 'shopCredits', string> & { fixedAssets: string | null };
  inventory: { category: string; qty: string; value: string | null }[];
  inventoryTotal: string | null;
  consignedPotential: string;
  trend: { bucket: string; points: TrendPoint[] };
  alerts: Record<'overdueVisits' | 'pendingPayments' | 'openSessions' | 'expiringLots' | 'lowStock', number>;
  factories: { id: string; code: string; nameAr: string; nameFr: string; revenue: string; produced: string }[];
}

/** Owner / admin overview: every figure comes from the ledger and stock movements, each links to its source list. */
export function DashboardPage() {
  const { t, i18n } = useTranslation();
  const { can } = useSession();
  const { factoryId } = useFactoryScope();
  const list = useListParams();
  const q = useQuery({
    queryKey: ['/dashboard', factoryId, list.from, list.to, list.all],
    queryFn: () => get<Dash>(`/dashboard${qs({ factoryId, from: list.from, to: list.to, all: list.all ? 1 : null })}`),
  });
  const d = q.data;
  const ar = i18n.language === 'ar';
  const alerts = d
    ? [
        { n: d.alerts.overdueVisits, label: t('dash.overdueVisits'), icon: CalendarClock, to: '/shops?due=overdue' },
        { n: d.alerts.pendingPayments, label: t('dash.pendingPayments'), icon: Wallet, to: '/finance?tab=pending' },
        { n: d.alerts.openSessions, label: t('dash.openSessions'), icon: Truck, to: '/fleet' },
        { n: d.alerts.expiringLots, label: t('dash.expiringLots'), icon: Clock, to: '/stock' },
        { n: d.alerts.lowStock, label: t('dash.lowStock'), icon: PackageMinus, to: '/stock' },
      ].filter((a) => a.n > 0)
    : [];

  return (
    <div className="flex flex-col gap-4">
      <ListSearchCard list={list} dates noSearch range={d?.range} />
      {q.isPending ? (
        <SkeletonRows rows={6} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : d ? (
        <>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Metric label={t('dash.revenue')} value={fmtMoney(d.period.revenue)} />
            <Metric label={t('dash.collections')} value={fmtMoney(d.period.collectionsVerified)} sub={Number(d.period.collectionsPending) ? `${t('dash.pending')}: ${fmtMoney(d.period.collectionsPending)}` : undefined} to={can('finance.view') ? '/finance' : undefined} />
            <Metric label={t('dash.grossProfit')} value={fmtMoney(d.period.grossProfit)} sub={`${t('dash.cogs')}: ${fmtMoney(d.period.cogs)}`} />
            <Metric label={t('dash.operatingProfit')} value={fmtMoney(d.period.operatingProfit)} sub={t('dash.beforeDep')} tone={Number(d.period.operatingProfit) < 0 ? 'danger' : undefined} />
            <Metric label={t('dash.opex')} value={fmtMoney(d.period.operatingExpenses)} sub={Number(d.period.inventoryLosses) ? `${t('dash.losses')}: ${fmtMoney(d.period.inventoryLosses)}` : undefined} to={can('finance.view') ? '/finance?tab=expenses' : undefined} />
            <Metric label={t('dash.receivables')} value={fmtMoney(d.balances.receivables)} to="/shops" />
            <Metric label={t('dash.financialTotal')} value={fmtMoney(d.balances.financialTotal)} to={can('finance.view') ? '/finance' : undefined} />
            <Metric label={t('dash.payables')} value={fmtMoney(d.balances.payables)} to={can('purchasing.view') ? '/purchases' : undefined} />
          </div>

          <p className="num -mt-2 text-xs text-muted">{t('dash.balancesAt', { date: fmtDate(d.toDate) })}</p>

          <div className="grid gap-4 lg:grid-cols-3">
            <Section title={t('dash.trend')} className="rounded-[var(--radius-card)] border border-line bg-surface p-3 lg:col-span-2">
              <TrendChart points={d.trend.points} labels={{ revenue: t('dash.revenue'), collections: t('dash.collections') }} />
            </Section>
            <Section title={t('dash.alerts')} className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
              {alerts.length ? (
                <ul className="flex flex-col divide-y divide-line">
                  {alerts.map((a) => (
                    <li key={a.label}>
                      <Link to={a.to} className="flex min-h-11 items-center gap-2 hover:text-primary">
                        <a.icon className="size-4 text-warning" aria-hidden />
                        <span className="flex-1">{a.label}</span>
                        <span className="num rounded-full bg-warning-pale px-2 text-sm font-semibold text-warning">{a.n}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="flex items-center gap-2 py-2 text-sm text-muted"><AlertTriangle className="size-4" aria-hidden />{t('dash.noAlerts')}</p>
              )}
            </Section>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Section title={t('dash.financialTotal')} className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
              <dl className="num grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-sm">
                {(['cash', 'wallets', 'bank', 'driverCustody'] as const).map((k) => (
                  <div key={k} className="contents"><dt className="text-muted">{t(`dash.${k}`)}</dt><dd className="text-end">{fmtMoney(d.balances[k])}</dd></div>
                ))}
                <dt className="border-t border-line pt-1.5 font-semibold">{t('common.total')}</dt><dd className="border-t border-line pt-1.5 text-end font-semibold">{fmtMoney(d.balances.financialTotal)}</dd>
                {Number(d.balances.walletPending) ? (<><dt className="text-warning">{t('dash.walletPending')}</dt><dd className="text-end text-warning">{fmtMoney(d.balances.walletPending)}</dd></>) : null}
              </dl>
            </Section>
            <Section title={t('dash.inventory')} className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
              <dl className="num grid grid-cols-[1fr_auto_auto] gap-x-3 gap-y-1.5 text-sm">
                {d.inventory.map((r) => (
                  <div key={r.category} className="contents">
                    <dt className="text-muted">{t(`cat.${r.category}`)}</dt>
                    <dd className="text-end text-muted">{fmtQty(r.qty)}</dd>
                    <dd className="text-end">{r.value !== null ? fmtMoney(r.value) : '—'}</dd>
                  </div>
                ))}
                {d.inventoryTotal !== null ? (<><dt className="border-t border-line pt-1.5 font-semibold">{t('common.total')}</dt><dd className="border-t border-line pt-1.5" /><dd className="border-t border-line pt-1.5 text-end font-semibold">{fmtMoney(d.inventoryTotal)}</dd></>) : null}
                <dt className="text-muted">{t('dash.consigned')}</dt><dd /><dd className="text-end">{fmtMoney(d.consignedPotential)}</dd>
                {d.balances.fixedAssets !== null ? (<><dt className="text-muted">{t('dash.fixedAssets')}</dt><dd /><dd className="text-end">{fmtMoney(d.balances.fixedAssets)}</dd></>) : null}
              </dl>
            </Section>
          </div>

          {d.factories.length > 1 ? (
            <Section title={t('dash.factories')} className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
              <table className="num w-full text-sm">
                <thead className="text-xs text-muted"><tr><th className="py-1 text-start font-medium">{t('common.factory')}</th><th className="py-1 text-end font-medium">{t('dash.revenue')}</th><th className="py-1 text-end font-medium">{t('dash.produced')}</th></tr></thead>
                <tbody>{d.factories.map((f) => <tr key={f.id} className="border-t border-line"><td className="py-1.5">{ar ? f.nameAr : f.nameFr}</td><td className="py-1.5 text-end">{fmtMoney(f.revenue)}</td><td className="py-1.5 text-end">{fmtQty(f.produced)}</td></tr>)}</tbody>
              </table>
            </Section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
