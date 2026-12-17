import { useQuery } from '@tanstack/react-query';
import type { Page } from '@bessma/shared';
import { get, qs } from './api';
import i18n from './i18n';

export interface Product {
  id: string;
  type: 'RAW' | 'PACKAGING' | 'FINISHED' | 'CONSUMABLE';
  sku: string | null;
  nameAr: string;
  nameFr: string;
  baseUnitId: string;
  baseUnit: string;
  tracksExpiry: boolean;
  shelfLifeDays: number | null;
  lowStockThreshold: string | null;
  defaultPrice: string | null;
  version: number;
  archived: boolean;
  units: { unitId: string; code: string; numerator: string; denominator: string }[];
}

export const pname = (p: { nameAr: string; nameFr: string }) => (i18n.language === 'ar' ? p.nameAr : p.nameFr);

export function useProducts(type?: string) {
  return useQuery({ queryKey: ['/products', 'all', type ?? ''], queryFn: () => get<Page<Product>>(`/products${qs({ type, limit: 100 })}`).then((p) => p.items), staleTime: 60_000 });
}

export interface PayMethod {
  id: string;
  nameAr: string;
  nameFr: string;
  kind: string;
}
export function usePaymentMethods() {
  return useQuery({ queryKey: ['/payment-methods'], queryFn: () => get<{ items: PayMethod[] }>('/payment-methods').then((r) => r.items), staleTime: 300_000 });
}

export interface MoneyAccount {
  id: string;
  code: string;
  nameAr: string;
  nameFr: string;
  kind: 'CASHBOX' | 'WALLET' | 'BANK' | 'DRIVER_CUSTODY';
  factoryId: string | null;
  driverId: string | null;
  driverName: string | null;
  balance: string;
}
export function useAccounts(enabled = true) {
  return useQuery({
    queryKey: ['/accounts'],
    queryFn: () => get<{ items: MoneyAccount[]; summary: Record<string, string> }>('/accounts'),
    enabled,
  });
}

/** "5.000000" -> "5"; keeps meaningful decimals. */
export const trimQty = (v: string | number | null | undefined) => (v === null || v === undefined ? '' : String(Number(v)));
