import { useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Factory, Languages, LogOut, Menu } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import type { Locale } from '@bessma/shared';
import { cn } from '../lib/cn';
import { navFor, ROUTE_TITLES, type NavItem } from '../lib/nav';
import { roleLine, useSession } from '../lib/session';
import { useFactoryScope } from '../lib/factoryScope';
import { applyLocale } from '../lib/i18n';
import { api } from '../lib/api';
import { Sheet } from './ui/sheet';

function useLocaleSwitch() {
  const { refresh } = useSession();
  return useMutation({
    mutationFn: async (l: Locale) => {
      applyLocale(l);
      await api('PATCH', '/me/preferences', { locale: l });
    },
    onSuccess: () => refresh(),
  });
}

function FactorySelect({ className }: { className?: string }) {
  const { me } = useSession();
  const { t, i18n } = useTranslation();
  const { factoryId, setFactoryId } = useFactoryScope();
  if (!me || me.factories.length === 0) return null;
  const name = (f: { nameAr: string; nameFr: string }) => (i18n.language === 'ar' ? f.nameAr : f.nameFr);
  if (me.factories.length === 1) {
    return (
      <span className={cn('inline-flex min-w-0 items-center gap-1.5 truncate text-sm text-muted', className)}>
        <Factory className="size-4" aria-hidden />
        {name(me.factories[0]!)}
      </span>
    );
  }
  return (
    <label className={cn('relative inline-flex min-w-0 items-center', className)}>
      <span className="sr-only">{t('common.factory')}</span>
      <Factory className="pointer-events-none absolute start-2.5 size-4 text-muted" aria-hidden />
      <select
        value={factoryId}
        onChange={(e) => setFactoryId(e.target.value)}
        className="min-h-10 w-full min-w-0 cursor-pointer truncate rounded-[var(--radius-input)] border border-line bg-surface ps-8 pe-2 text-sm"
      >
        <option value="all">{t('common.allFactories')}</option>
        {me.factories.map((f) => (
          <option key={f.id} value={f.id}>
            {name(f)}
          </option>
        ))}
      </select>
    </label>
  );
}

function LangToggle() {
  const { i18n, t } = useTranslation();
  const sw = useLocaleSwitch();
  const next: Locale = i18n.language === 'ar' ? 'fr' : 'ar';
  return (
    <button
      type="button"
      onClick={() => sw.mutate(next)}
      className="tap inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-[var(--radius-input)] px-2 text-sm font-medium hover:bg-bg"
      aria-label={t('common.language')}
    >
      <Languages className="size-4" aria-hidden />
      <span lang={next}>{next === 'ar' ? 'العربية' : 'Français'}</span>
    </button>
  );
}

function currentTitle(items: NavItem[], path: string) {
  const special = ROUTE_TITLES.find(([re]) => re.test(path));
  if (special) return special[1];
  const match = [...items].sort((a, b) => b.to.length - a.to.length).find((i) => (i.to === '/' ? path === '/' : path.startsWith(i.to)));
  return match?.label ?? 'nav.home';
}

export function AppShell() {
  const { me, logout } = useSession();
  const { t, i18n } = useTranslation();
  const loc = useLocation();
  const navigate = useNavigate();
  const [moreOpen, setMoreOpen] = useState(false);
  // sub-pages get a back button (predictable back on phones)
  const isSub = loc.pathname.split('/').filter(Boolean).length > 1 || loc.pathname === '/deliver';
  const Back = i18n.dir() === 'rtl' ? ArrowRight : ArrowLeft;
  if (!me) return null;
  const items = navFor(me);
  const main = items.filter((i) => i.main).slice(0, 4);

  return (
    <div className="flex min-h-[100dvh]">
      {/* Desktop sidebar: start side (left in LTR, right in RTL) */}
      <aside className="sticky top-0 hidden h-[100dvh] w-60 shrink-0 flex-col border-e border-line bg-surface lg:flex">
        <div className="flex items-center gap-2 px-4 py-4">
          <img src="/icon.svg" alt="" className="size-8" />
          <span className="text-lg font-bold text-primary">{t('app.name')}</span>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5 px-2" aria-label={t('nav.menu')}>
          {items.map((i) => (
            <NavLink
              key={i.to}
              to={i.to}
              end={i.to === '/'}
              className={({ isActive }) =>
                cn('flex min-h-11 items-center gap-3 rounded-[var(--radius-input)] px-3 text-[0.9375rem]', isActive ? 'bg-primary-pale font-semibold text-primary' : 'text-ink hover:bg-bg')
              }
            >
              <i.icon className="size-5 shrink-0" aria-hidden strokeWidth={1.75} />
              {t(i.label)}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-line p-3 text-sm">
          <div className="font-medium">{me.fullName}</div>
          <div className="text-muted">{roleLine(me, t, i18n.language)}</div>
          <button type="button" onClick={() => void logout()} className="tap mt-1 -ms-1 inline-flex cursor-pointer items-center gap-2 px-1 text-danger">
            <LogOut className="size-4" aria-hidden />
            {t('common.logout')}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-14 items-center gap-2 border-b border-line bg-surface/95 px-3 backdrop-blur lg:px-6">
          {isSub ? (
            <button type="button" onClick={() => navigate(-1)} className="tap -ms-2 inline-flex cursor-pointer items-center justify-center rounded-full hover:bg-bg" aria-label={t('common.back')}>
              <Back className="size-5" aria-hidden />
            </button>
          ) : null}
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold lg:text-xl">{t(currentTitle(items, loc.pathname))}</h1>
          <FactorySelect className="max-w-[55vw]" />
          <div className="hidden lg:block">
            <LangToggle />
          </div>
        </header>

        {/* pb clears the fixed bottom bar on phones */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-3 pt-3 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-4 lg:px-6 lg:pt-5 lg:pb-8">
          <Outlet />
        </main>
      </div>

      {/* Mobile bottom bar: main items + More */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface lg:hidden" aria-label={t('nav.menu')}>
        <ul className="grid" style={{ gridTemplateColumns: `repeat(${main.length + 1}, minmax(0, 1fr))` }}>
          {main.map((i) => (
            <li key={i.to}>
              <NavLink
                to={i.to}
                end={i.to === '/'}
                className={({ isActive }) =>
                  cn('flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-[0.75rem]', isActive ? 'font-semibold text-primary' : 'text-muted')
                }
              >
                {({ isActive }) => (
                  <>
                    <i.icon className="size-[22px]" aria-hidden strokeWidth={isActive ? 2.25 : 1.75} />
                    <span className="max-w-full truncate">{t(i.label)}</span>
                  </>
                )}
              </NavLink>
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              className="flex min-h-14 w-full cursor-pointer flex-col items-center justify-center gap-0.5 px-1 text-[0.75rem] text-muted"
            >
              <Menu className="size-[22px]" aria-hidden strokeWidth={1.75} />
              <span>{t('nav.more')}</span>
            </button>
          </li>
        </ul>
      </nav>

      <Sheet kind="nav" open={moreOpen} onOpenChange={setMoreOpen} title={t('nav.menu')}>
        <ul className="grid grid-cols-3 gap-2">
          {items.map((i) => (
            <li key={i.to}>
              <NavLink
                to={i.to}
                end={i.to === '/'}
                onClick={() => setMoreOpen(false)}
                className={({ isActive }) =>
                  cn(
                    'flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-[var(--radius-card)] border px-1 text-center text-sm',
                    isActive ? 'border-primary bg-primary-pale font-semibold text-primary' : 'border-line text-ink',
                  )
                }
              >
                <i.icon className="size-6" aria-hidden strokeWidth={1.75} />
                <span className="leading-tight">{t(i.label)}</span>
              </NavLink>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line">
          <div className="flex items-center justify-between gap-2 px-3 py-1">
            <span className="text-sm">
              <span className="font-medium">{me.fullName}</span>
              <span className="text-muted"> · {roleLine(me, t, i18n.language)}</span>
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-1">
            <span className="text-sm">{t('common.language')}</span>
            <LangToggle />
          </div>
          <button type="button" onClick={() => void logout()} className="tap flex cursor-pointer items-center gap-2 px-3 text-danger">
            <LogOut className="size-4" aria-hidden />
            {t('common.logout')}
          </button>
        </div>
      </Sheet>
    </div>
  );
}
