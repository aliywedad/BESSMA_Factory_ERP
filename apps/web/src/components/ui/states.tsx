import { RefreshCw, Inbox, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from './button';
import { ApiError } from '../../lib/api';

export function EmptyState({ text, action }: { text?: string; action?: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center text-muted">
      <Inbox className="size-8" aria-hidden strokeWidth={1.5} />
      <p>{text ?? t('common.noResults')}</p>
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useTranslation();
  const net = error instanceof ApiError && error.code === 'network';
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-4 py-8 text-center">
      {net ? <WifiOff className="size-7 text-danger" aria-hidden /> : null}
      <p className="text-danger">{net ? t('common.networkError') : t('common.error')}</p>
      {onRetry ? (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          <RefreshCw className="size-4" aria-hidden />
          {t('common.retry')}
        </Button>
      ) : null}
    </div>
  );
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2" aria-busy="true" aria-label={t('common.loading')}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
          <div className="skeleton h-4 w-1/2" />
          <div className="skeleton mt-2 h-3 w-1/3" />
        </div>
      ))}
    </div>
  );
}
