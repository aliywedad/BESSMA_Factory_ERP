import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, PackageMinus, PackagePlus, Play, Plus, Trash2, Truck } from 'lucide-react';
import { api, get, qs } from '../../lib/api';
import { pname, useProducts } from '../../lib/data';
import { fmtDate, fmtMoney, fmtQty } from '../../lib/format';
import { useSession } from '../../lib/session';
import { useFactoryScope } from '../../lib/factoryScope';
import { Button } from '../../components/ui/button';
import { Checkbox, Select } from '../../components/ui/field';
import { NumberInput } from '../../components/ui/qty';
import { Metric, Section } from '../../components/ui/metric';
import { Sheet } from '../../components/ui/sheet';
import { StatusLabel } from '../../components/ui/status';
import { EmptyState, ErrorState, SkeletonRows } from '../../components/ui/states';
import { FormError, SheetFooter } from '../../components/FormBits';

interface Lorry { id: string; code: string; plate: string | null; status: string; driverName: string | null; sessionId: string | null; sessionNumber: string | null; sessionDate: string | null; stockQty: string; returnsQty: string }

export function FleetPage() {
  const { t, i18n } = useTranslation();
  const { can } = useSession();
  const { factoryId } = useFactoryScope();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['/lorries', factoryId], queryFn: () => get<{ items: Lorry[] }>(`/lorries${qs({ factoryId })}`).then((r) => r.items) });
  const open = useMutation({ mutationFn: (lorryId: string) => api('POST', '/sessions', { lorryId }), onSuccess: () => qc.invalidateQueries({ queryKey: ['/lorries'] }) });
  const Chevron = i18n.dir() === 'rtl' ? ChevronLeft : ChevronRight;
  if (q.isPending) return <SkeletonRows />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data.length) return <EmptyState />;
  return (
    <div className="flex flex-col gap-3">
      <FormError error={open.error} />
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {q.data.map((l) => (
          <li key={l.id} className="flex flex-col gap-2 rounded-[var(--radius-card)] border border-line bg-surface p-3">
            <div className="flex items-start gap-2">
              <Truck className="mt-0.5 size-5 text-muted" aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{l.code} {l.plate ? <span dir="ltr" className="num text-sm text-muted">· {l.plate}</span> : null}</div>
                <div className="text-sm text-muted">{l.driverName ?? '—'}</div>
              </div>
              {l.sessionId ? <StatusLabel tone="info">{t('fleet.sessionOpen')}</StatusLabel> : <StatusLabel tone="neutral">{t('fleet.noSession')}</StatusLabel>}
            </div>
            <div className="num flex gap-4 text-sm">
              <span>{t('fleet.onLorry')}: <b>{fmtQty(l.stockQty)}</b></span>
              {Number(l.returnsQty) > 0 ? <span className="text-warning">{t('fleet.returns')}: <b>{fmtQty(l.returnsQty)}</b></span> : null}
            </div>
            {l.sessionId ? (
              <Link to={`/fleet/sessions/${l.sessionId}`} className="tap flex items-center justify-between rounded-[var(--radius-input)] border border-line px-3 hover:border-primary">
                <span className="num text-sm"><span dir="ltr">{l.sessionNumber}</span> · {fmtDate(l.sessionDate!)}</span>
                <Chevron className="size-5 text-muted" aria-hidden />
              </Link>
            ) : can('dispatch.manage') && l.driverName ? (
              <Button variant="secondary" loading={open.isPending && open.variables === l.id} onClick={() => open.mutate(l.id)}><Play className="size-4" aria-hidden />{t('fleet.openSession')}</Button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface SessionData {
  session: { id: string; number: string; status: string; businessDate: string; lorry: string; plate: string | null; driver: string; factoryId: string };
  stock: { kind: 'stock' | 'returns'; productId: string; nameAr: string; nameFr: string; lotId: string; lot: string; expiresOn: string | null; qty: string; value?: string }[];
  summary: { type: string; qty: string; value?: string }[];
  cash: { custody: string; collected: string; pendingVerification: string };
}

export function SessionPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { can } = useSession();
  const q = useQuery({ queryKey: ['/sessions', id], queryFn: () => get<SessionData>(`/sessions/${id}`) });
  const [sheet, setSheet] = useState<'load' | 'unload' | null>(null);
  if (q.isPending) return <SkeletonRows rows={5} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const { session, stock, summary, cash } = q.data;
  const open = session.status === 'OPEN';
  const onLorry = stock.filter((s) => s.kind === 'stock').reduce((t, s) => t + Number(s.qty), 0);
  const returns = stock.filter((s) => s.kind === 'returns').reduce((t, s) => t + Number(s.qty), 0);
  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">{session.lorry} · {session.driver}</h2>
          <StatusLabel tone={open ? 'info' : 'neutral'}>{open ? t('fleet.sessionOpen') : session.status}</StatusLabel>
        </div>
        <p className="num text-sm text-muted"><span dir="ltr">{session.number}</span> · {fmtDate(session.businessDate)}</p>
      </section>
      {open && can('dispatch.manage') ? (
        <div className="grid grid-cols-2 gap-2">
          <Button onClick={() => setSheet('load')}><PackagePlus className="size-5" aria-hidden />{t('fleet.load')}</Button>
          <Button variant="secondary" onClick={() => setSheet('unload')}><PackageMinus className="size-5" aria-hidden />{t('fleet.unload')}</Button>
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Metric label={t('fleet.onLorry')} value={fmtQty(onLorry)} />
        <Metric label={t('fleet.returns')} value={fmtQty(returns)} tone={returns ? 'warning' : undefined} />
        <Metric label={t('fleet.custody')} value={fmtMoney(cash.custody)} />
        <Metric label={t('fleet.collected')} value={fmtMoney(cash.collected)} sub={Number(cash.pendingVerification) ? `${t('dash.pending')}: ${fmtMoney(cash.pendingVerification)}` : undefined} />
      </div>
      <Section title={t('fleet.summary')}>
        <ul className="num grid grid-cols-2 gap-2 sm:grid-cols-4">
          {summary.map((s) => (
            <li key={s.type} className="rounded-[var(--radius-input)] border border-line bg-surface px-3 py-2 text-sm">
              <div className="text-muted">{t(`fleet.${s.type}`, { defaultValue: s.type })}</div>
              <div className="text-lg font-semibold">{fmtQty(s.qty)}</div>
            </li>
          ))}
        </ul>
      </Section>
      <Section title={t('fleet.onLorry')}>
        {stock.length ? (
          <ul className="flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
            {stock.map((s) => (
              <li key={`${s.kind}-${s.lotId}`} className="num flex items-center gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{pname(s)} <span dir="ltr" className="text-muted">· {s.lot}</span></span>
                {s.kind === 'returns' ? <StatusLabel tone="warning">{t('fleet.returns')}</StatusLabel> : null}
                <span className="font-semibold">{fmtQty(s.qty)}</span>
                {s.value !== undefined ? <span className="w-28 text-end text-muted">{fmtMoney(s.value)}</span> : null}
              </li>
            ))}
          </ul>
        ) : <EmptyState text={t('delivery.noStock')} />}
      </Section>
      {sheet ? <MoveSheet kind={sheet} session={session} lorryStock={stock} onClose={() => { setSheet(null); void q.refetch(); }} /> : null}
    </div>
  );
}

function MoveSheet({ kind, session, lorryStock, onClose }: { kind: 'load' | 'unload'; session: SessionData['session']; lorryStock: SessionData['stock']; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const finished = useProducts('FINISHED');
  const wh = useQuery({ queryKey: ['/stock', session.factoryId, 'FINISHED'], queryFn: () => get<{ items: { productId: string; qty: string }[] }>(`/stock${qs({ factoryId: session.factoryId, type: 'FINISHED' })}`).then((r) => r.items), enabled: kind === 'load' });
  const [lines, setLines] = useState<{ productId: string; qty: string }[]>([{ productId: '', qty: '' }]);
  const [returns, setReturns] = useState(kind === 'unload' && lorryStock.some((s) => s.kind === 'returns'));
  const avail = (pid: string) => (kind === 'load' ? (wh.data ?? []) : lorryStock.filter((s) => s.kind === 'stock')).filter((s) => s.productId === pid).reduce((t, s) => t + Number(s.qty), 0);
  const options = kind === 'load' ? (finished.data ?? []) : [...new Map(lorryStock.filter((s) => s.kind === 'stock').map((s) => [s.productId, { id: s.productId, nameAr: s.nameAr, nameFr: s.nameFr }])).values()];
  const valid = lines.filter((l) => l.productId && Number(l.qty) > 0);
  const over = valid.some((l) => Number(l.qty) > avail(l.productId));
  const m = useMutation({
    mutationFn: () => api('POST', `/sessions/${session.id}/${kind}`, { lines: valid, returns }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['/lorries'] }); void qc.invalidateQueries({ queryKey: ['/stock'] }); onClose(); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate(); };
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={`${t(`fleet.${kind}`)} · ${session.lorry}`} footer={<SheetFooter onCancel={onClose} form="move-form" loading={m.isPending} disabled={over || (!valid.length && !returns)} label={t('common.confirm')} />}>
      <form id="move-form" onSubmit={submit} className="flex flex-col gap-3" noValidate>
        {lines.map((l, i) => {
          const a = l.productId ? avail(l.productId) : null;
          return (
            <div key={i} className="grid grid-cols-[1fr_7rem_auto] items-start gap-2">
              <Select aria-label={t('common.product')} value={l.productId} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, productId: e.target.value } : x)))}>
                <option value="">{t('common.product')}</option>
                {options.map((p) => <option key={p.id} value={p.id}>{pname(p)}</option>)}
              </Select>
              <div>
                <NumberInput label={t('common.qty')} dp={0} value={l.qty} max={a ?? undefined} onChange={(v) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: v } : x)))} />
                {a !== null ? <p className="num mt-0.5 text-xs text-muted">{t('common.available')} {fmtQty(a)}</p> : null}
              </div>
              {lines.length > 1 ? <Button size="icon" variant="ghost" aria-label={t('common.remove')} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 className="size-4 text-danger" aria-hidden /></Button> : <span className="w-11" />}
            </div>
          );
        })}
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setLines([...lines, { productId: '', qty: '' }])}><Plus className="size-4" aria-hidden />{t('common.addRow')}</Button>
        {kind === 'unload' && lorryStock.some((s) => s.kind === 'returns') ? <Checkbox label={t('fleet.unloadReturns')} checked={returns} onChange={(e) => setReturns(e.target.checked)} /> : null}
        <FormError error={m.error} />
      </form>
    </Sheet>
  );
}
