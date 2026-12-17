import { defaultRange, listQuerySchema, type ListQuery, type Page } from '@bessma/shared';
import { badRequest } from './errors';

export interface ResolvedRange {
  from: string | null;
  to: string | null;
  all: boolean;
}

/** Date window for transactional lists: explicit from/to, "all", or the last 24h by default. */
export function resolveRange(q: Pick<ListQuery, 'from' | 'to' | 'all'>): ResolvedRange {
  if (q.all) return { from: null, to: null, all: true };
  const def = defaultRange();
  const from = q.from ?? (q.to ? new Date(new Date(q.to).getTime() - 24 * 3600_000).toISOString() : def.from);
  const to = q.to ?? def.to;
  if (new Date(from) > new Date(to)) throw badRequest('range', 'from is after to', { from: 'after_to' });
  return { from, to, all: false };
}

export function parseList(query: unknown) {
  return listQuerySchema.parse(query);
}

export function encodeCursor(parts: (string | number | Date)[]): string {
  return Buffer.from(JSON.stringify(parts.map((p) => (p instanceof Date ? p.toISOString() : p)))).toString('base64url');
}

export function decodeCursor(c: string | undefined): (string | number)[] | null {
  if (!c) return null;
  try {
    const v = JSON.parse(Buffer.from(c, 'base64url').toString('utf8'));
    if (!Array.isArray(v)) throw new Error();
    return v;
  } catch {
    throw badRequest('cursor', 'Invalid cursor');
  }
}

/** Takes limit+1 rows; builds the page and the next cursor from the last returned row. */
export function toPage<T>(rows: T[], limit: number, cursorOf: (r: T) => (string | number | Date)[], range: ResolvedRange | null): Page<T> {
  const more = rows.length > limit;
  const items = more ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  return { items, nextCursor: more && last ? encodeCursor(cursorOf(last)) : null, range };
}

/** LIKE pattern for a normalised search term; escapes wildcards. */
export function likePattern(normalised: string) {
  return `%${normalised.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}
