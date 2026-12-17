import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>,
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const badRequest = (code: string, msg: string, fields?: Record<string, string>) => new AppError(422, code, msg, fields);
export const forbidden = (code = 'forbidden', msg = 'Not allowed') => new AppError(403, code, msg);
export const notFound = (what = 'record') => new AppError(404, 'not_found', `${what} not found`);
export const conflict = (code: string, msg: string) => new AppError(409, code, msg);

export function zodFields(e: ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of e.issues) {
    const k = issue.path.join('.') || '_';
    if (!out[k]) out[k] = issue.code;
  }
  return out;
}

export function errorHandler(err: FastifyError | Error, req: FastifyRequest, reply: FastifyReply) {
  if (err instanceof AppError) {
    return reply.status(err.status).send({ error: { code: err.code, message: err.message, fields: err.fields, ...err.extra } });
  }
  if (err instanceof ZodError) {
    return reply.status(422).send({ error: { code: 'validation', message: 'Invalid input', fields: zodFields(err) } });
  }
  const pgCode = (err as { code?: string }).code;
  if (pgCode === '23505') return reply.status(409).send({ error: { code: 'duplicate', message: 'Already exists' } });
  if (pgCode === '23514' || pgCode === 'P0001') {
    req.log.warn({ err }, 'business rule rejected by database');
    return reply.status(422).send({ error: { code: 'rule', message: (err as Error).message } });
  }
  if (pgCode === '40001' || pgCode === '40P01') {
    return reply.status(409).send({ error: { code: 'retry', message: 'Concurrent update, retry' } });
  }
  const status = (err as FastifyError).statusCode;
  if (status === 429) return reply.status(429).send({ error: { code: 'rate_limited', message: 'Too many attempts' } });
  if (status && status < 500) {
    return reply.status(status).send({ error: { code: (err as FastifyError).code ?? 'bad_request', message: err.message } });
  }
  req.log.error({ err }, 'unhandled error');
  return reply.status(500).send({ error: { code: 'internal', message: 'Server error' } });
}
