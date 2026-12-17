import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Languages } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { applyLocale } from '../lib/i18n';
import { fmtDateTime } from '../lib/format';
import { Button } from '../components/ui/button';
import { Field, Input } from '../components/ui/field';

export function LoginPage() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [phone, setPhone] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api('POST', '/auth/login', { phone, secret });
      await qc.invalidateQueries({ queryKey: ['me'] });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'locked') setError(t('login.locked', { time: fmtDateTime(String(err.extra?.retryAt)) }));
      else if (err instanceof ApiError && err.status === 429) setError(t('login.tooMany'));
      else if (err instanceof ApiError && err.code === 'network') setError(t('common.networkError'));
      else setError(t('login.invalid'));
      setSecret('');
    } finally {
      setBusy(false);
    }
  }

  const other = i18n.language === 'ar' ? 'fr' : 'ar';
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center px-4 py-8">
      <button
        type="button"
        onClick={() => applyLocale(other)}
        className="tap absolute end-3 top-3 inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-input)] px-2 text-sm font-medium"
      >
        <Languages className="size-4" aria-hidden />
        <span lang={other}>{other === 'ar' ? 'العربية' : 'Français'}</span>
      </button>
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-2">
          <img src="/icon.svg" alt="" className="size-14" />
          <h1 className="text-2xl font-bold text-primary">{t('app.name')}</h1>
        </div>
        <form onSubmit={submit} className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-4 sm:p-6" noValidate>
          <h2 className="text-lg font-semibold">{t('login.title')}</h2>
          <Field label={t('login.phone')}>
            {(id) => (
              <Input
                id={id}
                dir="ltr"
                type="tel"
                inputMode="tel"
                autoComplete="username"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="num text-start"
              />
            )}
          </Field>
          <Field label={t('login.secret')}>
            {(id) => (
              <Input id={id} dir="ltr" type="password" autoComplete="current-password" required value={secret} onChange={(e) => setSecret(e.target.value)} className="text-start" />
            )}
          </Field>
          {error ? (
            <p role="alert" className="rounded-[var(--radius-input)] bg-danger-pale px-3 py-2 text-sm text-danger">
              {error}
            </p>
          ) : null}
          <Button type="submit" loading={busy} disabled={!phone || !secret}>
            {t('login.submit')}
          </Button>
        </form>
      </div>
    </div>
  );
}
