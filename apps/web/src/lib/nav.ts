import { Boxes, CalendarCheck, Factory, Home, Landmark, Package, Palette, ScrollText, Settings, ShieldCheck, ShoppingCart, Store, Truck, Users, type LucideIcon } from 'lucide-react';
import { grants } from '@bessma/shared';
import type { Me } from './session';

export interface NavItem {
  to: string;
  label: string; // i18n key
  icon: LucideIcon;
  main?: boolean;
}

/**
 * Only screens that exist and that the user's roles allow. The bottom bar shows the first four
 * "main" items; everything is in the More sheet.
 */
export function navFor(me: Me): NavItem[] {
  const can = (p: string) => me.role === 'SUPER_ADMIN' || grants(me.permissions, p);
  if (me.role === 'DRIVER') {
    return [
      { to: '/', label: 'nav.home', icon: Home, main: true },
      { to: '/shops', label: 'nav.shops', icon: Store, main: true },
      { to: '/visits', label: 'nav.visits', icon: CalendarCheck, main: true },
      { to: '/stock', label: 'nav.stock', icon: Boxes, main: true },
    ];
  }
  const items: NavItem[] = [{ to: '/', label: 'nav.home', icon: Home }];
  if (can('stock.view')) items.push({ to: '/stock', label: 'nav.stock', icon: Boxes });
  if (can('dispatch.view')) items.push({ to: '/fleet', label: 'nav.fleet', icon: Truck });
  if (can('finance.view')) items.push({ to: '/finance', label: 'nav.finance', icon: Landmark });
  if (can('sales.view')) items.push({ to: '/shops', label: 'nav.shops', icon: Store });
  if (can('purchasing.view')) items.push({ to: '/purchases', label: 'nav.purchases', icon: ShoppingCart });
  if (can('production.view')) items.push({ to: '/production', label: 'nav.production', icon: Factory });
  if (can('stock.view')) items.push({ to: '/catalog', label: 'nav.catalog', icon: Package });
  if (can('users.view')) items.push({ to: '/users', label: 'nav.users', icon: Users });
  if (can('users.view') || can('roles.manage')) items.push({ to: '/roles', label: 'nav.roles', icon: ShieldCheck });
  if (can('settings.manage') || can('purchasing.manage')) items.push({ to: '/settings', label: 'nav.settings', icon: Settings });
  if (can('audit.view')) items.push({ to: '/audit', label: 'nav.audit', icon: ScrollText });
  if (import.meta.env.DEV) items.push({ to: '/design', label: 'nav.design', icon: Palette });
  items.slice(0, 4).forEach((i) => (i.main = true));
  return items;
}

/** Titles for routes that are not menu entries. */
export const ROUTE_TITLES: [RegExp, string][] = [
  [/^\/deliver/, 'driver.newDelivery'],
  [/^\/shops\/[^/]+\/visit/, 'visit.title'],
  [/^\/fleet\/sessions\//, 'fleet.session'],
];
