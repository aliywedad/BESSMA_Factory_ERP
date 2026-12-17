import { hash, verify } from '@node-rs/argon2';
import { createHash, randomBytes } from 'node:crypto';
import { secretError, type Role } from '@bessma/shared';
import { env } from '../env';
import { badRequest } from './errors';

const ARGON = { algorithm: 2 /* Argon2id */, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashSecret = (s: string) => hash(s, ARGON);
export const verifySecret = (h: string, s: string) => verify(h, s).catch(() => false);

/** Used when the phone is unknown so response time does not reveal which phones exist. */
let dummyHash: string | undefined;
export async function burnVerify(s: string) {
  dummyHash ??= await hashSecret('not-a-real-secret-000');
  await verifySecret(dummyHash, s);
}

/** Drivers use a numeric PIN; everyone else a password. Minimum lengths come from env.secretPolicy. */
export function assertSecretFormat(role: Role, secret: string) {
  const err = secretError(role, secret, env.secretPolicy);
  if (err) throw badRequest('weak_secret', err === 'pin' ? 'PIN too short or not numeric' : 'Password too short', { secret: err });
}

export const newToken = () => randomBytes(32).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
