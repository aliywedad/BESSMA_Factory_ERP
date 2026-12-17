import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Pencil, Plus, UserMinus, UserPlus, Users } from 'lucide-react';
import { ADMIN_EXTRA_PERMISSIONS, DRIVER_PERMISSIONS, PERMISSION_GROUPS, ROLE_TARGETS, type Page, type RoleTarget } from '@bessma/shared';
import { ListSearchCard } from '../components/ListSearchCard';
import { RecordList } from '../components/RecordList';
import { Button } from '../components/ui/button';
import { Checkbox, Field, Input, Select } from '../components/ui/field';
import { Sheet } from '../components/ui/sheet';
import { StatusLabel } from '../components/ui/status';
import { EmptyState, ErrorState, SkeletonRows } from '../components/ui/states';
import { api, get, qs } from '../lib/api';
import { cn } from '../lib/cn';
import { fmtList } from '../lib/format';
import { permLabel } from '../lib/permissions';
import { useSession } from '../lib/session';
import { useDebounced, useListParams, useServerList } from '../lib/useList';
import type { RoleRow } from '../lib/useRoles';
import { useErrorText } from './Users';

export function RolesPage() {
  const { t, i18n } = useTranslation();
  const { can } = useSession();
  const qc = useQueryClient();
  const list = useListParams(['appliesTo', 'status']);
  const res = useServerList<RoleRow>('/roles', { q: list.q, appliesTo: list.filters.appliesTo, status: list.filters.status, limit: 30 });
  const [editing, setEditing] = useState<RoleRow | 'new' | null>(null);
  const [members, setMembers] = useState<RoleRow | null>(null);
  const canManage = can('roles.manage');
  const canAssign = can('users.manage');
  const name = (r: RoleRow) => (i18n.language === 'ar' ? r.nameAr : r.nameFr);

  const archive = useMutation({
    mutationFn: (r: RoleRow) => api('POST', `/roles/${r.id}/${r.archived ? 'restore' : 'archive'}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['/roles'] }),
  });

  const actions = (r: RoleRow) => (
    <>
      {canManage && !r.archived ? (
        <Button size="sm" variant="secondary" onClick={() => setEditing(r)}>
          <Pencil className="size-4" aria-hidden />
          {t('common.edit')}
        </Button>
      ) : null}
      {!r.archived ? (
        <Button size="sm" variant="secondary" onClick={() => setMembers(r)}>
          <Users className="size-4" aria-hidden />
          {t('customRoles.members')}
        </Button>
      ) : null}
      {canManage ? (
        <Button size="sm" variant={r.archived ? 'secondary' : 'danger'} loading={archive.isPending && archive.variables?.id === r.id} onClick={() => archive.mutate(r)}>
          {r.archived ? <ArchiveRestore className="size-4" aria-hidden /> : <Archive className="size-4" aria-hidden />}
          {r.archived ? t('customRoles.restore') : t('customRoles.archive')}
        </Button>
      ) : null}
    </>
  );

  return (
    <div className="flex flex-col gap-3">
      {canManage ? (
        <div className="flex justify-end">
          <Button onClick={() => setEditing('new')}>
            <Plus className="size-5" aria-hidden />
            {t('customRoles.new')}
          </Button>
        </div>
      ) : null}

      <ListSearchCard list={list} activeFilters={['appliesTo', 'status'].filter((k) => list.filters[k]).length} total={res.status === 'success' ? res.items.length : undefined} more={res.hasNextPage}>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('customRoles.appliesTo')}>
            {(id) => (
              <Select id={id} value={list.filters.appliesTo} onChange={(e) => list.update({ appliesTo: e.target.value || null })}>
                <option value="">{t('common.all')}</option>
                {ROLE_TARGETS.map((r) => (
                  <option key={r} value={r}>
                    {t(`roles.${r}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('common.status')}>
            {(id) => (
              <Select id={id} value={list.filters.status} onChange={(e) => list.update({ status: e.target.value || null })}>
                <option value="">{t('customRoles.active')}</option>
                <option value="archived">{t('customRoles.archived')}</option>
              </Select>
            )}
          </Field>
        </div>
      </ListSearchCard>

      <RecordList
        items={res.items}
        rowKey={(r) => r.id}
        status={res.status}
        error={res.error}
        refetch={() => void res.refetch()}
        hasNextPage={res.hasNextPage}
        fetchingNext={res.isFetchingNextPage}
        fetchNext={() => void res.fetchNextPage()}
        title={name}
        meta={(r) => `${t(`roles.${r.appliesTo}`)} · ${t('customRoles.memberCount', { count: r.userCount })}`}
        badge={(r) => (r.archived ? <StatusLabel tone="neutral">{t('customRoles.archived')}</StatusLabel> : <StatusLabel tone="info">{t('customRoles.permCount', { count: r.permissions.length })}</StatusLabel>)}
        details={(r) => [{ label: t('customRoles.permissions'), value: fmtList(r.permissions.map((p) => permLabel(t, p))) || '—' }]}
        actions={actions}
        columns={[
          { key: 'name', header: t('users.name'), cell: (r) => <span className="font-medium">{name(r)}</span> },
          { key: 'type', header: t('customRoles.appliesTo'), cell: (r) => t(`roles.${r.appliesTo}`) },
          { key: 'perms', header: t('customRoles.permissions'), cell: (r) => <span className="line-clamp-2 text-muted">{fmtList(r.permissions.map((p) => permLabel(t, p))) || '—'}</span> },
          { key: 'users', header: t('customRoles.members'), cell: (r) => <span className="num">{r.userCount}</span> },
        ]}
      />

      {editing ? <RoleForm role={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
      {members ? <MembersSheet role={members} canAssign={canAssign} onClose={() => setMembers(null)} /> : null}
    </div>
  );
}

type Access = 'none' | 'view' | 'manage';

function RoleForm({ role, onClose }: { role: RoleRow | null; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const [nameAr, setNameAr] = useState(role?.nameAr ?? '');
  const [nameFr, setNameFr] = useState(role?.nameFr ?? '');
  const [appliesTo, setAppliesTo] = useState<RoleTarget>(role?.appliesTo ?? 'ADMIN');
  const [perms, setPerms] = useState<Set<string>>(new Set(role?.permissions ?? []));

  const accessOf = (g: (typeof PERMISSION_GROUPS)[number]): Access => (g.manage && perms.has(g.manage) ? 'manage' : g.view && perms.has(g.view) ? 'view' : 'none');
  const setAccess = (g: (typeof PERMISSION_GROUPS)[number], a: Access) => {
    const next = new Set(perms);
    if (g.view) next.delete(g.view);
    if (g.manage) next.delete(g.manage);
    if (a === 'view' && g.view) next.add(g.view);
    if (a === 'manage' && g.manage) next.add(g.manage); // manage implies view
    setPerms(next);
  };
  const toggle = (p: string) => {
    const next = new Set(perms);
    if (next.has(p)) next.delete(p);
    else next.add(p);
    setPerms(next);
  };

  const save = useMutation({
    mutationFn: () =>
      role
        ? api('PATCH', `/roles/${role.id}`, { nameAr, nameFr, permissions: [...perms], version: role.version })
        : api('POST', '/roles', { nameAr, nameFr, appliesTo, permissions: [...perms] }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['/roles'] });
      void qc.invalidateQueries({ queryKey: ['me'] });
      onClose();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={role ? t('customRoles.edit') : t('customRoles.new')}
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="role-form" className="flex-[2]" loading={save.isPending} disabled={!nameAr.trim() || !nameFr.trim()}>
            {t('common.save')}
          </Button>
        </div>
      }
    >
      <form id="role-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label={t('customRoles.nameAr')}>{(id) => <Input id={id} dir="rtl" lang="ar" value={nameAr} onChange={(e) => setNameAr(e.target.value)} />}</Field>
        <Field label={t('customRoles.nameFr')}>{(id) => <Input id={id} dir="ltr" lang="fr" value={nameFr} onChange={(e) => setNameFr(e.target.value)} />}</Field>
        <Field label={t('customRoles.appliesTo')}>
          {(id) => (
            <Select
              id={id}
              value={appliesTo}
              disabled={!!role}
              onChange={(e) => {
                setAppliesTo(e.target.value as RoleTarget);
                setPerms(new Set());
              }}
            >
              {ROLE_TARGETS.map((r) => (
                <option key={r} value={r}>
                  {t(`roles.${r}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>

        {appliesTo === 'ADMIN' ? (
          <>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">{t('customRoles.permissions')}</legend>
              {PERMISSION_GROUPS.map((g) => {
                const current = accessOf(g);
                const options: Access[] = g.manage ? ['none', 'view', 'manage'] : ['none', 'view'];
                return (
                  <div key={g.key} className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-input)] border border-line px-3 py-2">
                    <span className="font-medium">{t(`modules.${g.key}`)}</span>
                    <div role="radiogroup" aria-label={t(`modules.${g.key}`)} className="grid grid-cols-3 gap-1 rounded-[var(--radius-input)] bg-bg p-1">
                      {options.map((o) => (
                        <button
                          key={o}
                          type="button"
                          role="radio"
                          aria-checked={current === o}
                          onClick={() => setAccess(g, o)}
                          className={cn(
                            'min-h-10 min-w-16 cursor-pointer rounded-md px-2 text-sm',
                            current === o ? (o === 'none' ? 'bg-surface font-semibold text-ink shadow-sm' : 'bg-primary font-semibold text-white') : 'text-muted',
                          )}
                        >
                          {t(`access.${o}`)}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </fieldset>
            <fieldset>
              <legend className="mb-1 text-sm font-medium">{t('customRoles.extras')}</legend>
              {ADMIN_EXTRA_PERMISSIONS.map((p) => (
                <Checkbox key={p} label={permLabel(t, p)} checked={perms.has(p)} onChange={() => toggle(p)} />
              ))}
            </fieldset>
          </>
        ) : (
          <fieldset>
            <legend className="mb-1 text-sm font-medium">{t('customRoles.permissions')}</legend>
            {DRIVER_PERMISSIONS.map((p) => (
              <Checkbox key={p} label={permLabel(t, p)} checked={perms.has(p)} onChange={() => toggle(p)} />
            ))}
          </fieldset>
        )}

        {save.error ? (
          <p role="alert" className="rounded-[var(--radius-input)] bg-danger-pale px-3 py-2 text-sm text-danger">
            {errText(save.error)}
          </p>
        ) : null}
      </form>
    </Sheet>
  );
}

interface Member {
  id: string;
  fullName: string;
  phone: string;
  disabled: boolean;
}

function MembersSheet({ role, canAssign, onClose }: { role: RoleRow; canAssign: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim());
  const members = useQuery({ queryKey: ['/roles', role.id, 'members'], queryFn: () => get<{ items: Member[] }>(`/roles/${role.id}/members`).then((r) => r.items) });
  const candidates = useQuery({
    queryKey: ['/users', 'candidates', role.appliesTo, dq],
    queryFn: () => get<Page<Member>>(`/users${qs({ q: dq, role: role.appliesTo, status: 'active', limit: 10 })}`).then((p) => p.items),
    enabled: canAssign && dq.length > 0,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['/roles'] });
    void qc.invalidateQueries({ queryKey: ['/users'] });
  };
  const add = useMutation({ mutationFn: (userId: string) => api('POST', `/roles/${role.id}/members`, { userId }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (userId: string) => api('DELETE', `/roles/${role.id}/members/${userId}`), onSuccess: refresh });
  const memberIds = new Set(members.data?.map((m) => m.id));
  const error = add.error ?? remove.error;

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={`${t('customRoles.members')} · ${i18n.language === 'ar' ? role.nameAr : role.nameFr}`}>
      <div className="flex flex-col gap-4">
        {canAssign ? (
          <div className="flex flex-col gap-2">
            <Field label={t('customRoles.addMember')}>
              {(id) => <Input id={id} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('common.search')} />}
            </Field>
            {candidates.data?.length ? (
              <ul className="flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line">
                {candidates.data.map((u) => (
                  <li key={u.id} className="flex items-center gap-2 px-3 py-1.5">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{u.fullName}</div>
                      <div dir="ltr" className="num text-start text-sm text-muted">{u.phone}</div>
                    </div>
                    {memberIds.has(u.id) ? (
                      <StatusLabel tone="success">{t('customRoles.isMember')}</StatusLabel>
                    ) : (
                      <Button size="sm" variant="secondary" loading={add.isPending && add.variables === u.id} onClick={() => add.mutate(u.id)}>
                        <UserPlus className="size-4" aria-hidden />
                        {t('customRoles.addMember')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ) : dq && candidates.isSuccess ? (
              <p className="text-sm text-muted">{t('common.noResults')}</p>
            ) : null}
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="rounded-[var(--radius-input)] bg-danger-pale px-3 py-2 text-sm text-danger">
            {errText(error)}
          </p>
        ) : null}

        <section>
          <h3 className="mb-2 text-sm font-medium">{t('customRoles.memberCount', { count: members.data?.length ?? 0 })}</h3>
          {members.isPending ? (
            <SkeletonRows rows={2} />
          ) : members.isError ? (
            <ErrorState error={members.error} onRetry={() => void members.refetch()} />
          ) : members.data.length === 0 ? (
            <EmptyState text={t('customRoles.noMembers')} />
          ) : (
            <ul className="flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line">
              {members.data.map((u) => (
                <li key={u.id} className="flex items-center gap-2 px-3 py-1.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{u.fullName}</div>
                    <div dir="ltr" className="num text-start text-sm text-muted">{u.phone}</div>
                  </div>
                  {u.disabled ? <StatusLabel tone="neutral">{t('common.disabled')}</StatusLabel> : null}
                  {canAssign ? (
                    <Button size="sm" variant="danger" loading={remove.isPending && remove.variables === u.id} onClick={() => remove.mutate(u.id)}>
                      <UserMinus className="size-4" aria-hidden />
                      {t('customRoles.remove')}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Sheet>
  );
}
