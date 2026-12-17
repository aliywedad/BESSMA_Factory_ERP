import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Factory } from 'lucide-react';
import { roleLine, useSession } from '../lib/session';
import { navFor } from '../lib/nav';

export function HomePage() {
  const { me } = useSession();
  const { t, i18n } = useTranslation();
  if (!me) return null;
  const links = navFor(me).filter((i) => i.to !== '/');
  const Chevron = i18n.dir() === 'rtl' ? ChevronLeft : ChevronRight;

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
        <p className="text-lg font-semibold">{t('home.hello', { name: me.fullName })}</p>
        <p className="text-sm text-muted">{roleLine(me, t, i18n.language)}</p>
        {me.factories.length ? (
          <ul className="mt-3 flex flex-wrap gap-2">
            {me.factories.map((f) => (
              <li key={f.id} className="inline-flex items-center gap-1.5 rounded-full bg-bg px-3 py-1 text-sm">
                <Factory className="size-4 text-muted" aria-hidden />
                {i18n.language === 'ar' ? f.nameAr : f.nameFr}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {links.length ? (
        <section>
          <h2 className="mb-2 text-sm font-medium text-muted">{t('home.quick')}</h2>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {links.map((l) => (
              <li key={l.to}>
                <Link to={l.to} className="flex min-h-14 items-center gap-3 rounded-[var(--radius-card)] border border-line bg-surface px-4 hover:border-primary">
                  <l.icon className="size-5 text-primary" aria-hidden strokeWidth={1.75} />
                  <span className="flex-1 font-medium">{t(l.label)}</span>
                  <Chevron className="size-5 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
