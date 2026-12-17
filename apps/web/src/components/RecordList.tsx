import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/cn';
import { Button } from './ui/button';
import { EmptyState, ErrorState, SkeletonRows } from './ui/states';

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
}

interface Props<T> {
  items: T[];
  rowKey: (r: T) => string;
  columns: Column<T>[];
  /** Mobile card: always-visible summary. */
  title: (r: T) => ReactNode;
  meta?: (r: T) => ReactNode;
  badge?: (r: T) => ReactNode;
  /** Mobile card: revealed on expand. */
  details?: (r: T) => { label: ReactNode; value: ReactNode }[];
  actions?: (r: T) => ReactNode;
  status: 'pending' | 'error' | 'success';
  error?: unknown;
  refetch?: () => void;
  hasNextPage?: boolean;
  fetchingNext?: boolean;
  fetchNext?: () => void;
  empty?: ReactNode;
}

export function RecordList<T>(p: Props<T>) {
  const { t } = useTranslation();
  if (p.status === 'pending') return <SkeletonRows />;
  if (p.status === 'error') return <ErrorState error={p.error} onRetry={p.refetch} />;
  if (p.items.length === 0) return <>{p.empty ?? <EmptyState />}</>;

  return (
    <div className="flex flex-col gap-3">
      {/* phones / tablets: expandable record cards */}
      <ul data-records className="grid gap-2 sm:grid-cols-2 lg:hidden">
        {p.items.map((r) => (
          <RecordCard key={p.rowKey(r)} row={r} {...p} />
        ))}
      </ul>

      {/* desktop: dense table in its own scroll container */}
      <div className="hidden overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface lg:block">
        <table className="w-full text-sm">
          <thead className="bg-bg text-start text-xs text-muted">
            <tr>
              {p.columns.map((c) => (
                <th key={c.key} scope="col" className={cn('px-3 py-2 text-start font-medium whitespace-nowrap', c.className)}>
                  {c.header}
                </th>
              ))}
              {p.actions ? <th className="px-3 py-2" /> : null}
            </tr>
          </thead>
          <tbody>
            {p.items.map((r) => (
              <tr key={p.rowKey(r)} className="border-t border-line hover:bg-bg/60">
                {p.columns.map((c) => (
                  <td key={c.key} className={cn('px-3 py-2 align-middle', c.className)}>
                    {c.cell(r)}
                  </td>
                ))}
                {p.actions ? <td className="px-3 py-1 text-end whitespace-nowrap">{p.actions(r)}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {p.hasNextPage ? (
        <Button variant="secondary" className="self-center" loading={p.fetchingNext} onClick={p.fetchNext}>
          {t('common.loadMore')}
        </Button>
      ) : null}
    </div>
  );
}

function RecordCard<T>({ row, title, meta, badge, details, actions }: Props<T> & { row: T }) {
  const [open, setOpen] = useState(false);
  const expandable = !!details || !!actions;
  return (
    <li className="rounded-[var(--radius-card)] border border-line bg-surface">
      <button
        type="button"
        onClick={() => expandable && setOpen((o) => !o)}
        aria-expanded={expandable ? open : undefined}
        className={cn('flex w-full items-start gap-2 p-3 text-start', expandable && 'cursor-pointer')}
      >
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{title(row)}</div>
          {meta ? <div className="num mt-0.5 truncate text-sm text-muted">{meta(row)}</div> : null}
        </div>
        {badge ? <div className="shrink-0">{badge(row)}</div> : null}
        {expandable ? <ChevronDown className={cn('mt-0.5 size-5 shrink-0 text-muted transition-transform', open && 'rotate-180')} aria-hidden /> : null}
      </button>
      {open ? (
        <div className="border-t border-line px-3 py-2">
          {details ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
              {details(row).map((d, i) => (
                <div key={i} className="contents">
                  <dt className="text-muted">{d.label}</dt>
                  <dd className="num min-w-0 break-words">{d.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {actions ? <div className="mt-2 flex flex-wrap gap-2">{actions(row)}</div> : null}
        </div>
      ) : null}
    </li>
  );
}
