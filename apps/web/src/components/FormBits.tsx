import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import { useSession } from '../lib/session';
import { useFactoryScope } from '../lib/factoryScope';
import { Field, Select } from './ui/field';
import { Button } from './ui/button';
import { errorText } from '../lib/errors';

/** Factory for a new document: the scoped one, else the user's first; a picker when they have several. */
export function useDefaultFactory() {
  const { me } = useSession();
  const { factoryId } = useFactoryScope();
  return factoryId !== 'all' ? factoryId : (me?.factories[0]?.id ?? '');
}

export function FactoryField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t, i18n } = useTranslation();
  const { me } = useSession();
  if (!me || me.factories.length < 2) return null;
  return (
    <Field label={t('common.factory')}>
      {(id) => (
        <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          {me.factories.map((f) => <option key={f.id} value={f.id}>{i18n.language === 'ar' ? f.nameAr : f.nameFr}</option>)}
        </Select>
      )}
    </Field>
  );
}

/** `duplicate`: message key for a 409 duplicate (defaults to "reference already used"). */
export function FormError({ error, duplicate }: { error: unknown; duplicate?: string }) {
  const { t } = useTranslation();
  if (!error) return null;
  return <p role="alert" className="rounded-[var(--radius-input)] bg-danger-pale px-3 py-2 text-sm text-danger">{errorText(t, error, duplicate)}</p>;
}

export function SheetFooter({ onCancel, form, loading, disabled, label }: { onCancel: () => void; form: string; loading?: boolean; disabled?: boolean; label?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-2">
      <Button variant="secondary" className="flex-1" onClick={onCancel}>{t('common.cancel')}</Button>
      <Button type="submit" form={form} className="flex-[2]" loading={loading} disabled={disabled}>{label ?? t('common.save')}</Button>
    </div>
  );
}
