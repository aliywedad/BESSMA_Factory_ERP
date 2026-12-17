import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { Page } from '@bessma/shared';
import { get, qs } from './api';

export type RangePreset = 'h24' | 'd7' | 'd30' | 'all' | 'custom';

/** List state lives in the URL so filters survive drill-down and back. */
export function useListParams(filterKeys: string[] = []) {
  const [sp, setSp] = useSearchParams();
  const q = sp.get('q') ?? '';
  const from = sp.get('from');
  const to = sp.get('to');
  const all = sp.get('all') === '1';
  const filters = Object.fromEntries(filterKeys.map((k) => [k, sp.get(k) ?? '']));

  const preset: RangePreset = all ? 'all' : from || to ? (sp.get('p') as RangePreset) || 'custom' : 'h24';

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '') next.delete(k);
      else next.set(k, v);
    }
    setSp(next, { replace: true });
  };

  const setPreset = (p: RangePreset) => {
    if (p === 'h24') return update({ from: null, to: null, all: null, p: null });
    if (p === 'all') return update({ from: null, to: null, all: '1', p: null });
    const days = p === 'd7' ? 7 : 30;
    const now = new Date();
    update({ from: new Date(now.getTime() - days * 86400_000).toISOString(), to: now.toISOString(), all: null, p });
  };

  return { q, from, to, all, preset, filters, update, setPreset, reset: () => setSp(new URLSearchParams(), { replace: true }) };
}

export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export function useServerList<T>(endpoint: string, params: Record<string, string | number | boolean | null | undefined>) {
  const key = useMemo(() => [endpoint, params], [endpoint, JSON.stringify(params)]);
  const query = useInfiniteQuery({
    queryKey: key,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => get<Page<T>>(`${endpoint}${qs({ ...params, cursor: pageParam })}`),
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const range = query.data?.pages[0]?.range ?? null;
  return { ...query, items, range };
}
