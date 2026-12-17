import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Pencil, Plus, UserCheck, UserX } from 'lucide-react';
import { ROLES, type Role } from '@bessma/shared';
import { ListSearchCard } from '../components/ListSearchCard';
import { RecordList } from '../components/RecordList';
import { Button } from '../components/ui/button';
import { Checkbox, Field, Input, Select } from '../components/ui/field';
import { Sheet } from '../components/ui/sheet';
import { StatusLabel } from '../components/ui/status';
import { api, ApiError } from '../lib/api';
import { fmtDate, fmtList } from '../lib/format';
import { useSession } from '../lib/session';
import { useListParams, useServerList } from '../lib/useList';
import { useActiveRoles, useSecretPolicy } from '../lib/useRoles';

interface UserRow {
  id: string;
  fullName: string;
  phone: string;
  role: Role;
  locale: 'ar' | 'fr';
  disabled: boolean;
  locked: boolean;
  createdAt: string;
  version: number;
  factoryIds: string[];
  roles: { id: string; nameAr: string; nameFr: string }[];
}

export function useErrorText() {
  const { t } = useTranslation();
  const policy = useSecretPolicy().data;
  return (e: unknown, role?: Role) => {
    if (!(e instanceof ApiError)) return t('common.error');
    if (e.code === 'weak_secret' || e.fields?.secret)
      return role === 'DRIVER' ? t('errors.weak_secret_pin', { min: policy?.pinMin ?? 4 }) : t('errors.weak_secret_pw', { min: policy?.passwordMin ?? 4 });
    if (e.code === 'duplicate') return t('errors.duplicate');
    if (e.code === 'stale') return t('errors.stale');
    if (e.code === 'escalation') return t('errors.escalation');
    if (e.code === 'role_kind') return t('errors.role_kind');
    if (e.status === 403) return t('errors.forbidden');
    if (e.code === 'network') return t('common.networkError');
    return t('errors.format');
  };
}

function StatusBadge({ u }: { u: UserRow }) {
  const { t } = useTranslation();
  if (u.disabled) return <StatusLabel tone="neutral">{t('common.disabled')}</StatusLabel>;
  if (u.locked) return <StatusLabel tone="warning">{t('common.locked')}</StatusLabel>;
  return <StatusLabel tone="success">{t('common.active')}</StatusLabel>;
}

export function UsersPage() {
  const { t, i18n } = useTranslation();
  const { me, can } = useSession();
  const qc = useQueryClient();
  const list = useListParams(['role', 'status', 'roleId']);
  const res = useServerList<UserRow>('/users', { q: list.q, role: list.filters.role, status: list.filters.status, roleId: list.filters.roleId, limit: 30 });
  const roles = useActiveRoles();
  const [editing, setEditing] = useState<UserRow | 'new' | null>(null);
  const [resetFor, setResetFor] = useState<UserRow | null>(null);
  const canManage = can('users.manage');
  const ar = i18n.language === 'ar';
  const factoryName = (id: string) => {
    const f = me?.factories.find((x) => x.id === id);
    return f ? (ar ? f.nameAr : f.nameFr) : '—';
  };
  const roleNames = (u: UserRow) => fmtList(u.roles.map((r) => (ar ? r.nameAr : r.nameFr)));
  const accountLabel = (u: UserRow) => (u.role === 'SUPER_ADMIN' ? t('roles.SUPER_ADMIN') : roleNames(u) || t(`roles.${u.role}`));

  const toggle = useMutation({
    mutationFn: (u: UserRow) => api('POST', `/users/${u.id}/${u.disabled ? 'activate' : 'deactivate'}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['/users'] }),
  });

  const actions = (u: UserRow) =>
    canManage && u.id !== me?.id ? (
      <>
        <Button size="sm" variant="secondary" onClick={() => setEditing(u)}>
          <Pencil className="size-4" aria-hidden />
          {t('common.edit')}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setResetFor(u)}>
          <KeyRound className="size-4" aria-hidden />
          {t('users.resetSecret')}
        </Button>
        <Button size="sm" variant={u.disabled ? 'secondary' : 'danger'} loading={toggle.isPending && toggle.variables?.id === u.id} onClick={() => toggle.mutate(u)}>
          {u.disabled ? <UserCheck className="size-4" aria-hidden /> : <UserX className="size-4" aria-hidden />}
          {u.disabled ? t('users.activate') : t('users.deactivate')}
        </Button>
      </>
    ) : null;

  const activeFilters = ['role', 'status', 'roleId'].filter((k) => list.filters[k]).length;

  return (
    <div className="flex flex-col gap-3">
      {canManage ? (
        <div className="flex justify-end">
          <Button onClick={() => setEditing('new')}>
            <Plus className="size-5" aria-hidden />
            {t('users.new')}
          </Button>
        </div>
      ) : null}

      <ListSearchCard list={list} activeFilters={activeFilters} total={res.status === 'success' ? res.items.length : undefined} more={res.hasNextPage}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Field label={t('users.role')}>
            {(id) => (
              <Select id={id} value={list.filters.role} onChange={(e) => list.update({ role: e.target.value || null })}>
                <option value="">{t('common.all')}</option>
                {ROLES.map((r) => (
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
                <option value="">{t('common.all')}</option>
                <option value="active">{t('common.active')}</option>
                <option value="disabled">{t('common.disabled')}</option>
              </Select>
            )}
          </Field>
          <Field label={t('users.customRoles')} className="col-span-2 sm:col-span-1">
            {(id) => (
              <Select id={id} value={list.filters.roleId} onChange={(e) => list.update({ roleId: e.target.value || null })}>
                <option value="">{t('common.all')}</option>
                {roles.data?.map((r) => (
                  <option key={r.id} value={r.id}>
                    {ar ? r.nameAr : r.nameFr}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      </ListSearchCard>

      <RecordList
        items={res.items}
        rowKey={(u) => u.id}
        status={res.status}
        error={res.error}
        refetch={() => void res.refetch()}
        hasNextPage={res.hasNextPage}
        fetchingNext={res.isFetchingNextPage}
        fetchNext={() => void res.fetchNextPage()}
        title={(u) => u.fullName}
        meta={(u) => (
          <>
            <span dir="ltr">{u.phone}</span> · {accountLabel(u)}
          </>
        )}
        badge={(u) => <StatusBadge u={u} />}
        details={(u) => [
          { label: t('users.role'), value: t(`roles.${u.role}`) },
          { label: t('users.customRoles'), value: roleNames(u) || '—' },
          { label: t('users.factories'), value: fmtList(u.factoryIds.map(factoryName)) || '—' },
          { label: t('users.created'), value: fmtDate(u.createdAt) },
        ]}
        actions={canManage ? actions : undefined}
        columns={[
          { key: 'name', header: t('users.name'), cell: (u) => <span className="font-medium">{u.fullName}</span> },
          { key: 'phone', header: t('users.phone'), cell: (u) => <span dir="ltr" className="num">{u.phone}</span> },
          { key: 'role', header: t('users.role'), cell: (u) => t(`roles.${u.role}`) },
          { key: 'roles', header: t('users.customRoles'), cell: (u) => <span className="text-muted">{roleNames(u) || '—'}</span> },
          { key: 'factories', header: t('users.factories'), cell: (u) => <span className="text-muted">{fmtList(u.factoryIds.map(factoryName)) || '—'}</span> },
          { key: 'status', header: t('common.status'), cell: (u) => <StatusBadge u={u} /> },
        ]}
      />

      {editing ? <UserForm user={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
      {resetFor ? <ResetSecret user={resetFor} onClose={() => setResetFor(null)} /> : null}
    </div>
  );
}

function UserForm({ user, onClose }: { user: UserRow | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { me } = useSession();
  const qc = useQueryClient();
  const errText = useErrorText();
  const ar = i18n.language === 'ar';
  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [role, setRole] = useState<Role>(user?.role ?? 'DRIVER');
  const [locale, setLocale] = useState<'ar' | 'fr'>(user?.locale ?? 'ar');
  const [factoryIds, setFactoryIds] = useState<string[]>(user?.factoryIds ?? (me?.factories.length === 1 ? [me.factories[0]!.id] : []));
  const [roleIds, setRoleIds] = useState<string[]>(user?.roles.map((r) => r.id) ?? []);
  const [secret, setSecret] = useState('');

  const builtIns: Role[] = me?.role === 'SUPER_ADMIN' ? [...ROLES] : ['ADMIN', 'DRIVER'];
  const scoped = role !== 'SUPER_ADMIN';
  const available = useActiveRoles(scoped ? role : undefined, scoped);

  const save = useMutation({
    mutationFn: () => {
      const body = { fullName, role, locale, factoryIds: scoped ? factoryIds : [], roleIds: scoped ? roleIds : [] };
      return user ? api('PATCH', `/users/${user.id}`, { ...body, version: user.version }) : api('POST', '/users', { ...body, phone, secret });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['/users'] });
      void qc.invalidateQueries({ queryKey: ['/roles'] });
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  const fieldErr = (k: string) => {
    if (!(save.error instanceof ApiError) || !save.error.fields?.[k]) return undefined;
    if (k === 'secret') return errText(save.error, role);
    return t(save.error.fields[k] === 'required' ? 'errors.required' : 'errors.format');
  };
  const flip = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={user ? t('users.edit') : t('users.new')}
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="user-form" className="flex-[2]" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </div>
      }
    >
      <form id="user-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label={t('users.name')} error={fieldErr('fullName')}>
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!d} required value={fullName} onChange={(e) => setFullName(e.target.value)} />}
        </Field>
        {!user ? (
          <Field label={t('users.phone')} error={fieldErr('phone')}>
            {(id, d) => (
              <Input id={id} aria-describedby={d} aria-invalid={!!d} dir="ltr" type="tel" inputMode="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} className="num text-start" />
            )}
          </Field>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('users.role')}>
            {(id) => (
              <Select
                id={id}
                value={role}
                onChange={(e) => {
                  setRole(e.target.value as Role);
                  setRoleIds([]);
                }}
              >
                {builtIns.map((r) => (
                  <option key={r} value={r}>
                    {t(`roles.${r}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('common.language')}>
            {(id) => (
              <Select id={id} value={locale} onChange={(e) => setLocale(e.target.value as 'ar' | 'fr')}>
                <option value="ar">العربية</option>
                <option value="fr">Français</option>
              </Select>
            )}
          </Field>
        </div>
        {scoped ? (
          <>
            <fieldset>
              <legend className="mb-1 text-sm font-medium">{t('users.factories')}</legend>
              {me?.factories.map((f) => (
                <Checkbox key={f.id} label={ar ? f.nameAr : f.nameFr} checked={factoryIds.includes(f.id)} onChange={() => setFactoryIds(flip(factoryIds, f.id))} />
              ))}
              {fieldErr('factoryIds') ? <p className="text-sm text-danger">{fieldErr('factoryIds')}</p> : null}
            </fieldset>
            <fieldset>
              <legend className="mb-1 text-sm font-medium">{t('users.customRoles')}</legend>
              {available.data?.length ? (
                available.data.map((r) => (
                  <Checkbox
                    key={r.id}
                    label={
                      <>
                        {ar ? r.nameAr : r.nameFr} <span className="text-sm text-muted">· {t('customRoles.permCount', { count: r.permissions.length })}</span>
                      </>
                    }
                    checked={roleIds.includes(r.id)}
                    onChange={() => setRoleIds(flip(roleIds, r.id))}
                  />
                ))
              ) : (
                <p className="text-sm text-muted">—</p>
              )}
            </fieldset>
          </>
        ) : (
          <p className="rounded-[var(--radius-input)] bg-info-pale px-3 py-2 text-sm text-info">{t('customRoles.superAdminAll')}</p>
        )}
        {!user ? (
          <Field label={role === 'DRIVER' ? t('users.pin') : t('users.password')} error={fieldErr('secret')}>
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                aria-invalid={!!d}
                dir="ltr"
                type="password"
                autoComplete="new-password"
                inputMode={role === 'DRIVER' ? 'numeric' : undefined}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                className="text-start"
              />
            )}
          </Field>
        ) : null}
        {save.error && !fieldErr('secret') ? (
          <p role="alert" className="rounded-[var(--radius-input)] bg-danger-pale px-3 py-2 text-sm text-danger">
            {errText(save.error, role)}
          </p>
        ) : null}
      </form>
    </Sheet>
  );
}

function ResetSecret({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [secret, setSecret] = useState('');
  const m = useMutation({ mutationFn: () => api('POST', `/users/${user.id}/reset-secret`, { secret }), onSuccess: onClose });
  return (
    <Sheet
      open
      kind="nav"
      onOpenChange={(o) => !o && onClose()}
      title={`${t('users.resetSecret')} · ${user.fullName}`}
      footer={
        <Button className="w-full" loading={m.isPending} disabled={!secret} onClick={() => m.mutate()}>
          {t('common.save')}
        </Button>
      }
    >
      <Field label={user.role === 'DRIVER' ? t('users.pin') : t('users.password')} error={m.error ? errText(m.error, user.role) : undefined}>
        {(id, d) => (
          <Input
            id={id}
            aria-describedby={d}
            aria-invalid={!!d}
            dir="ltr"
            type="password"
            autoComplete="new-password"
            inputMode={user.role === 'DRIVER' ? 'numeric' : undefined}
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            className="text-start"
          />
        )}
      </Field>
    </Sheet>
  );
}
