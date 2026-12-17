import type { Db } from '../db';
import type { Actor } from './auth';
import { AppError } from './errors';

/** The driver's active lorry and its open session, if any. */
export async function driverState(trx: Db, actor: Actor) {
  const asg = await trx
    .selectFrom('driver_assignment as d')
    .innerJoin('lorry as l', 'l.id', 'd.lorry_id')
    .select(['l.id as lorry_id', 'l.code', 'l.plate', 'l.factory_id'])
    .where('d.driver_id', '=', actor.id)
    .where('d.valid_to', 'is', null)
    .executeTakeFirst();
  if (!asg) return { lorry: null, session: null };
  const session = await trx
    .selectFrom('distribution_session')
    .select(['id', 'number', 'business_date', 'factory_id', 'opened_at'])
    .where('lorry_id', '=', asg.lorry_id)
    .where('driver_id', '=', actor.id)
    .where('status', '=', 'OPEN')
    .executeTakeFirst();
  return { lorry: asg, session: session ?? null };
}

export async function requireOpenSession(trx: Db, actor: Actor) {
  if (actor.role !== 'DRIVER') throw new AppError(403, 'driver_only', 'Only drivers record this');
  const st = await driverState(trx, actor);
  if (!st.lorry) throw new AppError(422, 'no_lorry', 'No lorry assigned');
  if (!st.session) throw new AppError(422, 'no_session', 'No open session for your lorry');
  return { lorry: st.lorry, session: st.session };
}

/** Drivers only see shops assigned to them. */
export async function assertShopAccess(trx: Db, actor: Actor, shopId: string) {
  const shop = await trx.selectFrom('shop').selectAll().where('id', '=', shopId).where('company_id', '=', actor.companyId).executeTakeFirst();
  if (!shop) throw new AppError(404, 'not_found', 'shop not found');
  if (actor.role === 'DRIVER') {
    const ok = await trx.selectFrom('shop_assignment').select('shop_id').where('shop_id', '=', shopId).where('driver_id', '=', actor.id).executeTakeFirst();
    if (!ok) throw new AppError(403, 'shop_scope', 'Shop not assigned to you');
  }
  return shop;
}
