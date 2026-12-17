import { useTranslation } from 'react-i18next';
import { ListSearchCard } from '../components/ListSearchCard';
import { RecordList } from '../components/RecordList';
import { fmtDateTime } from '../lib/format';
import { useListParams, useServerList } from '../lib/useList';

interface AuditRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorName: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  createdAt: string;
}

function Json({ v }: { v: unknown }) {
  if (v === null || v === undefined) return <span className="text-muted">—</span>;
  return (
    <pre dir="ltr" className="max-h-40 overflow-auto rounded bg-bg p-2 text-start text-xs whitespace-pre-wrap">
      {JSON.stringify(v, null, 1)}
    </pre>
  );
}

export function AuditPage() {
  const { t } = useTranslation();
  const actionLabel = (a: string) => t(`auditActions.${a.replace('.', '_')}`, { defaultValue: a });
  const list = useListParams();
  const res = useServerList<AuditRow>('/audit', { q: list.q, from: list.from, to: list.to, all: list.all ? 1 : null, limit: 30 });

  return (
    <div className="flex flex-col gap-3">
      <ListSearchCard list={list} dates range={res.range} total={res.status === 'success' ? res.items.length : undefined} more={res.hasNextPage} />
      <RecordList
        items={res.items}
        rowKey={(r) => r.id}
        status={res.status}
        error={res.error}
        refetch={() => void res.refetch()}
        hasNextPage={res.hasNextPage}
        fetchingNext={res.isFetchingNextPage}
        fetchNext={() => void res.fetchNextPage()}
        title={(r) => actionLabel(r.action)}
        meta={(r) => `${r.actorName ?? '—'} · ${fmtDateTime(r.createdAt)}`}
        details={(r) => [
          { label: t('audit.entity'), value: <span dir="ltr">{`${r.entityType} ${r.entityId ?? ''}`}</span> },
          { label: t('audit.ip'), value: <span dir="ltr">{r.ip ?? '—'}</span> },
          { label: t('audit.before'), value: <Json v={r.before} /> },
          { label: t('audit.after'), value: <Json v={r.after} /> },
        ]}
        columns={[
          { key: 'time', header: t('audit.time'), cell: (r) => <span className="num whitespace-nowrap">{fmtDateTime(r.createdAt)}</span> },
          { key: 'actor', header: t('audit.actor'), cell: (r) => r.actorName ?? '—' },
          { key: 'action', header: t('audit.action'), cell: (r) => actionLabel(r.action) },
          { key: 'entity', header: t('audit.entity'), cell: (r) => <span dir="ltr" className="text-muted">{r.entityType}</span> },
          { key: 'ip', header: t('audit.ip'), cell: (r) => <span dir="ltr" className="num text-muted">{r.ip ?? ''}</span> },
        ]}
      />
    </div>
  );
}
