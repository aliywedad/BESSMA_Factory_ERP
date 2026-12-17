import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, Outlet, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './styles.css';
import './lib/i18n';
import { SessionProvider, useSession } from './lib/session';
import { FactoryScopeProvider } from './lib/factoryScope';
import { AppShell } from './components/AppShell';
import { LoginPage } from './pages/Login';
import { HomePage } from './pages/Home';
import { UsersPage } from './pages/Users';
import { AuditPage } from './pages/Audit';
import { RolesPage } from './pages/Roles';
import { DesignSystemPage } from './pages/DesignSystem';
import { DriverHome } from './pages/driver/Home';
import { MyStock } from './pages/driver/MyStock';
import { DeliveryPage } from './pages/driver/Delivery';
import { VisitPage } from './pages/driver/Visit';
import { ShopsPage } from './pages/Shops';
import { ShopDetailPage } from './pages/ShopDetail';
import { DashboardPage } from './pages/admin/Dashboard';
import { PurchasesPage } from './pages/admin/Purchases';
import { ProductionPage } from './pages/admin/Production';
import { FleetPage, SessionPage } from './pages/admin/Fleet';
import { StockPage } from './pages/admin/Stock';
import { FinancePage } from './pages/admin/Finance';
import { CatalogPage } from './pages/admin/Catalog';
import { SettingsPage } from './pages/admin/Settings';
import { grants } from '@bessma/shared';

function HomeRoute() {
  const { me } = useSession();
  if (me?.role === 'DRIVER') return <DriverHome />;
  if (me && (me.role === 'SUPER_ADMIN' || grants(me.permissions, 'reports.view'))) return <DashboardPage />;
  return <HomePage />;
}
function StockRoute() {
  const { me } = useSession();
  return me?.role === 'DRIVER' ? <MyStock /> : <StockPage />;
}
import { ErrorState } from './components/ui/states';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: 1 } },
});

function Gate() {
  const { me, loading } = useSession();
  if (loading) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center">
        <img src="/icon.svg" alt="" className="size-12 animate-pulse" />
      </div>
    );
  }
  if (!me) return <LoginPage />;
  return (
    <FactoryScopeProvider>
      <Outlet />
    </FactoryScopeProvider>
  );
}

const router = createBrowserRouter([
  {
    element: <Gate />,
    errorElement: <ErrorState error={new Error('route')} onRetry={() => location.reload()} />,
    children: [
      {
        element: <AppShell />,
        children: [
          { index: true, element: <HomeRoute /> },
          { path: 'stock', element: <StockRoute /> },
          { path: 'shops', element: <ShopsPage /> },
          { path: 'visits', element: <ShopsPage defaultDue="due" /> },
          { path: 'shops/:id', element: <ShopDetailPage /> },
          { path: 'shops/:id/visit', element: <VisitPage /> },
          { path: 'deliver', element: <DeliveryPage /> },
          { path: 'purchases', element: <PurchasesPage /> },
          { path: 'production', element: <ProductionPage /> },
          { path: 'fleet', element: <FleetPage /> },
          { path: 'fleet/sessions/:id', element: <SessionPage /> },
          { path: 'finance', element: <FinancePage /> },
          { path: 'catalog', element: <CatalogPage /> },
          { path: 'users', element: <UsersPage /> },
          { path: 'audit', element: <AuditPage /> },
          { path: 'roles', element: <RolesPage /> },
          { path: 'settings', element: <SettingsPage /> },
          ...(import.meta.env.DEV ? [{ path: 'design', element: <DesignSystemPage /> }] : []),
          { path: '*', element: <Navigate to="/" replace /> },
        ],
      },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <RouterProvider router={router} />
      </SessionProvider>
    </QueryClientProvider>
  </StrictMode>,
);
