import { normSearch } from '@bessma/shared';
import type { Db } from '../db';
import type { Actor } from './auth';

export interface AuditInput {
  action: string;
  entityType: string;
  entityId?: string | null;
  factoryId?: string | null;
  before?: unknown;
  after?: unknown;
  label?: string;
}

const SECRET_KEYS = /secret|pin|password|token|hash/i;
function redact(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redact);
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEYS.test(k) ? '[redacted]' : redact(x)]));
  }
  return v;
}

export async function writeAudit(trx: Db, actor: Actor | { companyId: string; id: string | null; fullName: string; ip?: string; userAgent?: string }, a: AuditInput) {
  await trx
    .insertInto('audit_event')
    .values({
      company_id: actor.companyId,
      factory_id: a.factoryId ?? null,
      actor_id: actor.id,
      action: a.action,
      entity_type: a.entityType,
      entity_id: a.entityId ?? null,
      before: a.before === undefined ? null : JSON.stringify(redact(a.before)),
      after: a.after === undefined ? null : JSON.stringify(redact(a.after)),
      ip: actor.ip ?? null,
      user_agent: actor.userAgent ?? null,
      search_text: normSearch([a.action, a.entityType, a.label ?? '', actor.fullName].join(' ')),
    })
    .execute();
}
