import { useTranslation } from 'react-i18next';
import { Boxes } from 'lucide-react';
import { useDriverHome } from './Home';
import { pname } from '../../lib/data';
import { fmtDate, fmtQty } from '../../lib/format';
import { Section } from '../../components/ui/metric';
import { EmptyState, ErrorState, SkeletonRows } from '../../components/ui/states';
import { StatusLabel } from '../../components/ui/status';
import { businessDate, addDays } from '@bessma/shared';

export function MyStock() {
  const { t } = useTranslation();
  const q = useDriverHome();
  if (q.isPending) return <SkeletonRows />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const today = businessDate();
  const soon = addDays(today, 3);
  const block = (kind: 'stock' | 'returns') => {
    const rows = q.data.stock.filter((s) => s.kind === kind);
    if (!rows.length) return <EmptyState text={kind === 'stock' ? t('delivery.noStock') : t('common.noResults')} />;
    return (
      <ul className="flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
        {rows.map((r) => (
          <li key={`${r.kind}-${r.lotId}`} className="flex items-center gap-3 px-3 py-2">
            <Boxes className="size-5 shrink-0 text-muted" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{pname(r)}</div>
              <div className="num text-sm text-muted">
                {t('common.lot')} <span dir="ltr">{r.lot}</span>
                {r.expiresOn ? ` · ${fmtDate(r.expiresOn)}` : ''}
              </div>
            </div>
            {r.expiresOn && r.expiresOn < today ? <StatusLabel tone="danger">{t('stockp.expired')}</StatusLabel> : r.expiresOn && r.expiresOn <= soon ? <StatusLabel tone="warning">{t('stockp.expiresSoon')}</StatusLabel> : null}
            <span className="num text-lg font-semibold">{fmtQty(r.qty)}</span>
          </li>
        ))}
      </ul>
    );
  };
  return (
    <div className="flex flex-col gap-4">
      <Section title={`${t('driver.unitsOnLorry')} · ${fmtQty(q.data.unitsOnLorry)}`}>{block('stock')}</Section>
      {Number(q.data.returnsAboard) > 0 ? <Section title={`${t('driver.returnsAboard')} · ${fmtQty(q.data.returnsAboard)}`}>{block('returns')}</Section> : null}
    </div>
  );
}
