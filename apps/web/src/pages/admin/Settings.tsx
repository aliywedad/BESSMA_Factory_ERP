import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Pencil, Plus } from 'lucide-react';
import { api, get, qs } from '../../lib/api';
import { fmtMoney } from '../../lib/format';
import { useSession } from '../../lib/session';
import { useListParams, useServerList } from '../../lib/useList';
import { ListSearchCard } from '../../components/ListSearchCard';
import { RecordList, type Column } from '../../components/RecordList';
import { Button } from '../../components/ui/button';
import { Chips } from '../../components/ui/chips';
import { Field, Input, Select } from '../../components/ui/field';
import { NumberInput } from '../../components/ui/qty';
import { Sheet } from '../../components/ui/sheet';
import { StatusLabel } from '../../components/ui/status';
import { FormError, SheetFooter } from '../../components/FormBits';

type Tab = 'units' | 'suppliers' | 'categories' | 'accounts' | 'factories' | 'lorries';
const TABS: Tab[] = ['units', 'suppliers', 'categories', 'accounts', 'factories', 'lorries'];

interface Row { id: string; archived: boolean }
interface Unit extends Row { code: string; nameAr: string; nameFr: string; products: number }
interface Supplier extends Row { name: string; phone: string | null; notes: string | null; purchases: number }
interface Category extends Row { nameAr: string; nameFr: string; code: string; expenses: number }
interface MoneyAccount extends Row { code: string; nameAr: string; nameFr: string; kind: 'CASHBOX' | 'WALLET' | 'BANK'; factoryId: string | null; factoryAr: string | null; factoryFr: string | null; balance: string }
interface FactoryRow extends Row { code: string; nameAr: string; nameFr: string; locationText: string | null; lorries: number; users: number }
interface Lorry extends Row { code: string; plate: string | null; status: 'ACTIVE' | 'MAINTENANCE' | 'RETIRED'; notes: string | null; factoryId: string; factoryAr: string; factoryFr: string; driverId: string | null; driverName: string | null; sessionOpen: boolean }

const ENDPOINT: Record<Tab, string> = {
  units: '/settings/units', suppliers: '/settings/suppliers', categories: '/settings/expense-categories',
  accounts: '/settings/accounts', factories: '/settings/factories', lorries: '/settings/lorries',
};
/** Lists elsewhere in the app that read the same data. */
const DEPENDENT: Record<Tab, string[]> = {
  units: ['/units', '/products'], suppliers: ['/suppliers'], categories: ['/expense-categories'],
  accounts: ['/accounts', '/payment-methods'], factories: ['me', '/factories'], lorries: ['/lorries'],
};

function useBilingual() {
  const { i18n } = useTranslation();
  return (ar: string | null | undefined, fr: string | null | undefined) => (i18n.language === 'ar' ? ar : fr) ?? '';
}

export function SettingsPage() {
  const { t } = useTranslation();
  const { can } = useSession();
  const list = useListParams(['tab', 'status']);
  const full = can('settings.manage');
  const tabs = full ? TABS : (['suppliers'] as Tab[]);
  const tab = (tabs.includes(list.filters.tab as Tab) ? list.filters.tab : tabs[0]) as Tab;
  return (
    <div className="flex flex-col gap-3">
      <Chips<Tab> label={t('nav.settings')} value={tab} onChange={(v) => list.update({ tab: v, q: null, status: null })} options={tabs.map((x) => ({ value: x, label: t(`settings.${x}`) }))} />
      <TabBody key={tab} tab={tab} list={list} />
    </div>
  );
}

function TabBody({ tab, list }: { tab: Tab; list: ReturnType<typeof useListParams> }) {
  const { t } = useTranslation();
  const { me } = useSession();
  const qc = useQueryClient();
  const b = useBilingual();
  const archived = list.filters.status === 'archived';
  const res = useServerList<Row>(ENDPOINT[tab], { q: list.q, status: archived ? 'archived' : null });
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const canWrite = tab !== 'factories' || me?.role === 'SUPER_ADMIN';

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: [ENDPOINT[tab]] });
    for (const k of DEPENDENT[tab]) void qc.invalidateQueries({ queryKey: [k] });
  };
  const toggle = useMutation({
    mutationFn: (r: Row) => api('PATCH', `${ENDPOINT[tab]}/${r.id}`, tab === 'lorries' ? { status: r.archived ? 'ACTIVE' : 'RETIRED' } : { archived: !r.archived }),
    onSuccess: refresh,
  });

  const view = VIEWS(t, b)[tab];
  const actions = canWrite
    ? (r: Row) => (
        <>
          {!r.archived ? <Button size="sm" variant="secondary" onClick={() => setEditing(r)}><Pencil className="size-4" aria-hidden />{t('common.edit')}</Button> : null}
          <Button size="sm" variant={r.archived ? 'secondary' : 'danger'} loading={toggle.isPending && toggle.variables?.id === r.id} onClick={() => toggle.mutate(r)}>
            {r.archived ? <ArchiveRestore className="size-4" aria-hidden /> : <Archive className="size-4" aria-hidden />}
            {r.archived ? t('customRoles.restore') : t('customRoles.archive')}
          </Button>
        </>
      )
    : undefined;

  return (
    <>
      {canWrite ? <div className="flex justify-end"><Button onClick={() => setEditing('new')}><Plus className="size-5" aria-hidden />{t('common.new')}</Button></div> : null}
      <ListSearchCard list={list} activeFilters={archived ? 1 : 0} total={res.status === 'success' ? res.items.length : undefined}>
        <Field label={t('common.status')}>
          {(id) => (
            <Select id={id} value={list.filters.status} onChange={(e) => list.update({ status: e.target.value || null })}>
              <option value="">{t('customRoles.active')}</option>
              <option value="archived">{t('customRoles.archived')}</option>
            </Select>
          )}
        </Field>
      </ListSearchCard>
      {toggle.error ? <FormError error={toggle.error} /> : null}
      <RecordList<Row>
        items={res.items} rowKey={(r) => r.id} status={res.status} error={res.error} refetch={() => void res.refetch()}
        title={view.title} meta={view.meta} badge={view.badge} details={view.details} columns={view.columns} actions={actions}
      />
      {editing ? <FormFor tab={tab} row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { refresh(); setEditing(null); }} /> : null}
    </>
  );
}

type View = { title: (r: Row) => ReactNode; meta?: (r: Row) => ReactNode; badge?: (r: Row) => ReactNode; details?: (r: Row) => { label: ReactNode; value: ReactNode }[]; columns: Column<Row>[] };

function VIEWS(t: TFunction, b: ReturnType<typeof useBilingual>): Record<Tab, View> {
  const archivedBadge = (r: Row) => (r.archived ? <StatusLabel tone="neutral">{t('customRoles.archived')}</StatusLabel> : null);
  const ltr = (v: ReactNode) => <span dir="ltr" className="num">{v || '—'}</span>;
  const as = <T,>(f: (r: T) => ReactNode) => (r: Row) => f(r as unknown as T);
  type Detail = { label: ReactNode; value: ReactNode };
  const asD = <T,>(f: (r: T) => Detail[]) => (r: Row) => f(r as unknown as T);
  return {
    units: {
      title: as<Unit>((r) => b(r.nameAr, r.nameFr)),
      meta: as<Unit>((r) => `${r.code} · ${t('settings.productCount', { count: r.products })}`),
      badge: archivedBadge,
      columns: [
        { key: 'c', header: t('settings.code'), cell: as<Unit>((r) => ltr(r.code)) },
        { key: 'ar', header: t('customRoles.nameAr'), cell: as<Unit>((r) => r.nameAr) },
        { key: 'fr', header: t('customRoles.nameFr'), cell: as<Unit>((r) => r.nameFr) },
        { key: 'p', header: t('nav.catalog'), cell: as<Unit>((r) => <span className="num">{r.products}</span>), className: 'text-end' },
      ],
    },
    suppliers: {
      title: as<Supplier>((r) => r.name),
      meta: as<Supplier>((r) => <span dir="ltr">{r.phone ?? ''}</span>),
      badge: archivedBadge,
      details: asD<Supplier>((r) => [{ label: t('common.notes'), value: r.notes ?? '—' }, { label: t('nav.purchases'), value: r.purchases }]),
      columns: [
        { key: 'n', header: t('fin.name'), cell: as<Supplier>((r) => <span className="font-medium">{r.name}</span>) },
        { key: 'p', header: t('settings.phone'), cell: as<Supplier>((r) => ltr(r.phone)) },
        { key: 'x', header: t('common.notes'), cell: as<Supplier>((r) => <span className="line-clamp-1 text-muted">{r.notes ?? '—'}</span>) },
        { key: 'c', header: t('nav.purchases'), cell: as<Supplier>((r) => <span className="num">{r.purchases}</span>), className: 'text-end' },
      ],
    },
    categories: {
      title: as<Category>((r) => b(r.nameAr, r.nameFr)),
      meta: as<Category>((r) => `${r.code} · ${t('settings.expenseCount', { count: r.expenses })}`),
      badge: archivedBadge,
      columns: [
        { key: 'c', header: t('settings.code'), cell: as<Category>((r) => ltr(r.code)) },
        { key: 'ar', header: t('customRoles.nameAr'), cell: as<Category>((r) => r.nameAr) },
        { key: 'fr', header: t('customRoles.nameFr'), cell: as<Category>((r) => r.nameFr) },
        { key: 'e', header: t('fin.expenses'), cell: as<Category>((r) => <span className="num">{r.expenses}</span>), className: 'text-end' },
      ],
    },
    accounts: {
      title: as<MoneyAccount>((r) => b(r.nameAr, r.nameFr)),
      meta: as<MoneyAccount>((r) => `${t(`fin.${r.kind}`)}${r.factoryId ? ` · ${b(r.factoryAr, r.factoryFr)}` : ''} · ${fmtMoney(r.balance)}`),
      badge: archivedBadge,
      details: asD<MoneyAccount>((r) => [{ label: t('settings.code'), value: ltr(r.code) }]),
      columns: [
        { key: 'n', header: t('fin.name'), cell: as<MoneyAccount>((r) => <span className="font-medium">{b(r.nameAr, r.nameFr)}</span>) },
        { key: 'k', header: t('common.type'), cell: as<MoneyAccount>((r) => t(`fin.${r.kind}`)) },
        { key: 'f', header: t('common.factory'), cell: as<MoneyAccount>((r) => (r.factoryId ? b(r.factoryAr, r.factoryFr) : t('settings.allFactories'))) },
        { key: 'c', header: t('settings.code'), cell: as<MoneyAccount>((r) => ltr(r.code)) },
        { key: 'b', header: t('fin.closing'), cell: as<MoneyAccount>((r) => <span className="num">{fmtMoney(r.balance)}</span>), className: 'text-end' },
      ],
    },
    factories: {
      title: as<FactoryRow>((r) => b(r.nameAr, r.nameFr)),
      meta: as<FactoryRow>((r) => [r.code, r.locationText].filter(Boolean).join(' · ')),
      badge: archivedBadge,
      details: asD<FactoryRow>((r) => [{ label: t('settings.lorries'), value: r.lorries }, { label: t('nav.users'), value: r.users }]),
      columns: [
        { key: 'c', header: t('settings.code'), cell: as<FactoryRow>((r) => ltr(r.code)) },
        { key: 'n', header: t('fin.name'), cell: as<FactoryRow>((r) => <span className="font-medium">{b(r.nameAr, r.nameFr)}</span>) },
        { key: 'l', header: t('settings.location'), cell: as<FactoryRow>((r) => r.locationText ?? '—') },
        { key: 'o', header: t('settings.lorries'), cell: as<FactoryRow>((r) => <span className="num">{r.lorries}</span>), className: 'text-end' },
        { key: 'u', header: t('nav.users'), cell: as<FactoryRow>((r) => <span className="num">{r.users}</span>), className: 'text-end' },
      ],
    },
    lorries: {
      title: as<Lorry>((r) => `${r.code}${r.plate ? ` · ${r.plate}` : ''}`),
      meta: as<Lorry>((r) => `${b(r.factoryAr, r.factoryFr)} · ${r.driverName ?? t('settings.noDriver')}`),
      badge: as<Lorry>((r) => (r.status === 'ACTIVE' ? (r.sessionOpen ? <StatusLabel tone="info">{t('fleet.sessionOpen')}</StatusLabel> : null) : <StatusLabel tone={r.status === 'RETIRED' ? 'neutral' : 'warning'}>{t(`settings.${r.status}`)}</StatusLabel>)),
      details: asD<Lorry>((r) => [{ label: t('common.notes'), value: r.notes ?? '—' }]),
      columns: [
        { key: 'c', header: t('fleet.lorry'), cell: as<Lorry>((r) => <span className="font-medium">{r.code}</span>) },
        { key: 'p', header: t('settings.plate'), cell: as<Lorry>((r) => ltr(r.plate)) },
        { key: 'f', header: t('common.factory'), cell: as<Lorry>((r) => b(r.factoryAr, r.factoryFr)) },
        { key: 'd', header: t('fleet.driver'), cell: as<Lorry>((r) => r.driverName ?? <span className="text-muted">{t('settings.noDriver')}</span>) },
        { key: 's', header: t('common.status'), cell: as<Lorry>((r) => t(`settings.${r.status}`)) },
      ],
    },
  };
}

// ---- forms -------------------------------------------------------------------

function FormFor({ tab, row, onClose, onSaved }: { tab: Tab; row: Row | null; onClose: () => void; onSaved: () => void }) {
  const p = { onClose, onSaved };
  switch (tab) {
    case 'units': return <UnitForm row={row as Unit | null} {...p} />;
    case 'suppliers': return <SupplierForm row={row as Supplier | null} {...p} />;
    case 'categories': return <CategoryForm row={row as Category | null} {...p} />;
    case 'accounts': return <AccountForm row={row as MoneyAccount | null} {...p} />;
    case 'factories': return <FactoryForm row={row as FactoryRow | null} {...p} />;
    case 'lorries': return <LorryForm row={row as Lorry | null} {...p} />;
  }
}

/** Sheet + form + save mutation shared by every settings form. */
function FormSheet({ endpoint, id, body, valid, onClose, onSaved, children }: { endpoint: string; id?: string; body: () => unknown; valid: boolean; onClose: () => void; onSaved: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  const m = useMutation({ mutationFn: () => api(id ? 'PATCH' : 'POST', id ? `${endpoint}/${id}` : endpoint, body()), onSuccess: onSaved });
  const submit = (e: FormEvent) => { e.preventDefault(); if (valid) m.mutate(); };
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={id ? t('common.edit') : t('common.new')} footer={<SheetFooter onCancel={onClose} form="settings-form" loading={m.isPending} disabled={!valid} />}>
      <form id="settings-form" onSubmit={submit} className="grid grid-cols-2 gap-3" noValidate>
        {children}
        <div className="col-span-2"><FormError error={m.error} duplicate="errors.duplicate" /></div>
      </form>
    </Sheet>
  );
}

function Names({ ar, fr, setAr, setFr }: { ar: string; fr: string; setAr: (v: string) => void; setFr: (v: string) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('customRoles.nameAr')}>{(id) => <Input id={id} dir="rtl" lang="ar" value={ar} onChange={(e) => setAr(e.target.value)} />}</Field>
      <Field label={t('customRoles.nameFr')}>{(id) => <Input id={id} dir="ltr" lang="fr" value={fr} onChange={(e) => setFr(e.target.value)} />}</Field>
    </>
  );
}

type FormProps<T> = { row: T | null; onClose: () => void; onSaved: () => void };

function UnitForm({ row, ...p }: FormProps<Unit>) {
  const { t } = useTranslation();
  const [code, setCode] = useState(row?.code ?? '');
  const [ar, setAr] = useState(row?.nameAr ?? '');
  const [fr, setFr] = useState(row?.nameFr ?? '');
  return (
    <FormSheet endpoint={ENDPOINT.units} id={row?.id} body={() => ({ code, nameAr: ar, nameFr: fr })} valid={!!(code.trim() && ar.trim() && fr.trim())} {...p}>
      <Field label={t('settings.code')} className="col-span-2">{(id) => <Input id={id} dir="ltr" className="text-start" maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />}</Field>
      <Names ar={ar} fr={fr} setAr={setAr} setFr={setFr} />
    </FormSheet>
  );
}

function SupplierForm({ row, ...p }: FormProps<Supplier>) {
  const { t } = useTranslation();
  const [name, setName] = useState(row?.name ?? '');
  const [phone, setPhone] = useState(row?.phone ?? '');
  const [notes, setNotes] = useState(row?.notes ?? '');
  return (
    <FormSheet endpoint={ENDPOINT.suppliers} id={row?.id} body={() => ({ name, phone, notes })} valid={!!name.trim()} {...p}>
      <Field label={t('fin.name')} className="col-span-2">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label={t('settings.phone')} className="col-span-2">{(id) => <Input id={id} dir="ltr" inputMode="tel" className="text-start" value={phone} onChange={(e) => setPhone(e.target.value)} />}</Field>
      <Field label={t('common.notes')} className="col-span-2">{(id) => <Input id={id} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
    </FormSheet>
  );
}

function CategoryForm({ row, ...p }: FormProps<Category>) {
  const [ar, setAr] = useState(row?.nameAr ?? '');
  const [fr, setFr] = useState(row?.nameFr ?? '');
  return (
    <FormSheet endpoint={ENDPOINT.categories} id={row?.id} body={() => ({ nameAr: ar, nameFr: fr })} valid={!!(ar.trim() && fr.trim())} {...p}>
      <Names ar={ar} fr={fr} setAr={setAr} setFr={setFr} />
    </FormSheet>
  );
}

function FactorySelect({ value, onChange, allowNone }: { value: string; onChange: (v: string) => void; allowNone?: boolean }) {
  const { t } = useTranslation();
  const { me } = useSession();
  const b = useBilingual();
  return (
    <Field label={t('common.factory')} className="col-span-2">
      {(id) => (
        <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          {allowNone ? <option value="">{t('settings.allFactories')}</option> : null}
          {me?.factories.map((f) => <option key={f.id} value={f.id}>{b(f.nameAr, f.nameFr)}</option>)}
        </Select>
      )}
    </Field>
  );
}

function AccountForm({ row, ...p }: FormProps<MoneyAccount>) {
  const { t } = useTranslation();
  const { me } = useSession();
  const [kind, setKind] = useState<MoneyAccount['kind']>(row?.kind ?? 'CASHBOX');
  const [factoryId, setFactoryId] = useState(row?.factoryId ?? me?.factories[0]?.id ?? '');
  const [ar, setAr] = useState(row?.nameAr ?? '');
  const [fr, setFr] = useState(row?.nameFr ?? '');
  const [opening, setOpening] = useState('');
  const fid = kind === 'CASHBOX' && !factoryId ? (me?.factories[0]?.id ?? '') : factoryId;
  const body = () => (row ? { nameAr: ar, nameFr: fr } : { kind, nameAr: ar, nameFr: fr, factoryId: fid || null, openingBalance: opening || null });
  return (
    <FormSheet endpoint={ENDPOINT.accounts} id={row?.id} body={body} valid={!!(ar.trim() && fr.trim() && (kind !== 'CASHBOX' || fid))} {...p}>
      {row ? null : (
        <>
          <Field label={t('common.type')} className="col-span-2">
            {(id) => (
              <Select id={id} value={kind} onChange={(e) => setKind(e.target.value as MoneyAccount['kind'])}>
                {(['CASHBOX', 'WALLET', 'BANK'] as const).map((k) => <option key={k} value={k}>{t(`fin.${k}`)}</option>)}
              </Select>
            )}
          </Field>
          <FactorySelect value={fid} onChange={setFactoryId} allowNone={kind !== 'CASHBOX'} />
        </>
      )}
      <Names ar={ar} fr={fr} setAr={setAr} setFr={setFr} />
      {row ? null : <Field label={t('fin.opening')} className="col-span-2">{(id) => <NumberInput id={id} value={opening} onChange={setOpening} />}</Field>}
    </FormSheet>
  );
}

function FactoryForm({ row, ...p }: FormProps<FactoryRow>) {
  const { t } = useTranslation();
  const { refresh } = useSession();
  const [code, setCode] = useState(row?.code ?? '');
  const [ar, setAr] = useState(row?.nameAr ?? '');
  const [fr, setFr] = useState(row?.nameFr ?? '');
  const [loc, setLoc] = useState(row?.locationText ?? '');
  return (
    <FormSheet endpoint={ENDPOINT.factories} id={row?.id} body={() => ({ code, nameAr: ar, nameFr: fr, locationText: loc })} valid={!!(code.trim() && ar.trim() && fr.trim())} onClose={p.onClose} onSaved={() => { void refresh(); p.onSaved(); }}>
      <Field label={t('settings.code')}>{(id) => <Input id={id} dir="ltr" className="text-start" maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />}</Field>
      <Field label={t('settings.location')}>{(id) => <Input id={id} value={loc} onChange={(e) => setLoc(e.target.value)} />}</Field>
      <Names ar={ar} fr={fr} setAr={setAr} setFr={setFr} />
    </FormSheet>
  );
}

function LorryForm({ row, ...p }: FormProps<Lorry>) {
  const { t } = useTranslation();
  const { me } = useSession();
  const [factoryId, setFactoryId] = useState(row?.factoryId ?? me?.factories[0]?.id ?? '');
  const [code, setCode] = useState(row?.code ?? '');
  const [plate, setPlate] = useState(row?.plate ?? '');
  const [notes, setNotes] = useState(row?.notes ?? '');
  const [driverId, setDriverId] = useState(row?.driverId ?? '');
  const [status, setStatus] = useState<Lorry['status']>(row?.status ?? 'ACTIVE');
  const drivers = useQuery({
    queryKey: ['/settings/drivers', factoryId],
    enabled: !!factoryId,
    queryFn: () => get<{ items: { id: string; fullName: string; phone: string; lorryCode: string | null }[] }>(`/settings/drivers${qs({ factoryId })}`).then((r) => r.items),
  });
  const body = () => ({ code, plate, notes, driverId: driverId || null, ...(row ? { status } : { factoryId }) });
  return (
    <FormSheet endpoint={ENDPOINT.lorries} id={row?.id} body={body} valid={!!(code.trim() && factoryId)} {...p}>
      {row ? null : <FactorySelect value={factoryId} onChange={(v) => { setFactoryId(v); setDriverId(''); }} />}
      <Field label={t('fleet.lorry')}>{(id) => <Input id={id} dir="ltr" className="text-start" maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />}</Field>
      <Field label={t('settings.plate')}>{(id) => <Input id={id} dir="ltr" className="text-start" value={plate} onChange={(e) => setPlate(e.target.value)} />}</Field>
      <Field label={t('fleet.driver')} className="col-span-2">
        {(id) => (
          <Select id={id} value={driverId} onChange={(e) => setDriverId(e.target.value)} disabled={row?.sessionOpen}>
            <option value="">{t('settings.noDriver')}</option>
            {drivers.data?.map((d) => (
              <option key={d.id} value={d.id}>{d.fullName}{d.lorryCode && d.lorryCode !== row?.code ? ` (${d.lorryCode})` : ''}</option>
            ))}
          </Select>
        )}
      </Field>
      {row ? (
        <Field label={t('common.status')} className="col-span-2">
          {(id) => (
            <Select id={id} value={status} onChange={(e) => setStatus(e.target.value as Lorry['status'])} disabled={row.sessionOpen}>
              {(['ACTIVE', 'MAINTENANCE'] as const).map((s) => <option key={s} value={s}>{t(`settings.${s}`)}</option>)}
            </Select>
          )}
        </Field>
      ) : null}
      <Field label={t('common.notes')} className="col-span-2">{(id) => <Input id={id} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
    </FormSheet>
  );
}
