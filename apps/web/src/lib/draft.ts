import { useEffect, useState } from 'react';

/**
 * Form draft kept for this tab only (sessionStorage), so going back and forth does not lose entries.
 * Never the source of truth: cleared after a successful post.
 */
export function useDraft<T>(key: string, initial: T): [T, (v: T | ((p: T) => T)) => void, () => void] {
  const k = `draft:${key}`;
  const [v, setV] = useState<T>(() => {
    try {
      const s = sessionStorage.getItem(k);
      return s ? (JSON.parse(s) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* storage unavailable */
    }
  }, [k, v]);
  return [v, setV, () => { try { sessionStorage.removeItem(k); } catch { /* ignore */ } }];
}
