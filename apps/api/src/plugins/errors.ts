import fp from 'fastify-plugin';
import { ZodError } from 'zod';
import { toFieldErrors } from '@pagode/contracts';
import type { FastifyError, FastifyInstance } from 'fastify';
import { AppError } from '../shared/errors';
import { sendProblem } from '../shared/http/problem';

const DB_UNAVAILABLE_CODES = new Set([
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  '57P01',
  '57P03',
  'P1001',
  'P1002',
  'P1017',
]);

export function isDatabaseUnavailable(error: unknown): boolean {
  const seen = new Set<unknown>();
  let cur: unknown = error;
  while (cur && typeof cur === 'object' && !seen.has(cur)) {
    seen.add(cur);
    const code = (cur as { code?: unknown }).code;
    if (typeof code === 'string' && DB_UNAVAILABLE_CODES.has(code)) return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

async function errorsPlugin(app: FastifyInstance): Promise<void> {
  app.setNotFoundHandler((_request, reply) => sendProblem(reply, 404, 'NOT_FOUND'));

  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    if (error instanceof AppError) {
      return sendProblem(reply, error.status, error.code, {
        errors: error.options.fieldErrors,
        retryAfterSeconds: error.options.retryAfterSeconds,
      });
    }
    if (error instanceof ZodError) {
      return sendProblem(reply, 422, 'VALIDATION_ERROR', { errors: toFieldErrors(error) });
    }

    const status = (error as FastifyError).statusCode;
    const fcode = (error as FastifyError).code ?? '';
    if (status === 429) {
      const header = Number(reply.getHeader('retry-after'));
      return sendProblem(reply, 429, 'RATE_LIMITED', {
        retryAfterSeconds: Number.isFinite(header) && header > 0 ? Math.ceil(header) : undefined,
      });
    }
    if (status === 413) return sendProblem(reply, 413, 'PAYLOAD_TOO_LARGE');
    if (status === 415) return sendProblem(reply, 415, 'UNSUPPORTED_MEDIA_TYPE');
    if (status === 400 && fcode.startsWith('FST_ERR_CTP')) {
      return sendProblem(reply, 400, 'VALIDATION_ERROR', { errors: { _form: 'Corpo inválido.' } });
    }
    if (isDatabaseUnavailable(error)) {
      request.log.error({ err: error }, 'banco de dados indisponível');
      return sendProblem(reply, 503, 'SERVICE_UNAVAILABLE');
    }

    // Qualquer outra coisa é falha nossa: log interno completo, resposta genérica (RN-14).
    request.log.error({ err: error }, 'erro não tratado');
    return sendProblem(reply, 500, 'INTERNAL_ERROR');
  });
}

export const errors = fp(errorsPlugin, { name: 'pagode-errors' });
