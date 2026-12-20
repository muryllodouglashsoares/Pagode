import type { FastifyReply } from 'fastify';
import { PROBLEM_CONTENT_TYPE } from '@pagode/contracts';
import type { ErrorCode, Problem } from '@pagode/contracts';

const TITLES: Partial<Record<number, string>> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

/** Resposta RFC 9457. `detail` é genérico: nunca carrega entrada do usuário nem detalhes internos. */
export function sendProblem(
  reply: FastifyReply,
  status: number,
  code: ErrorCode,
  extras: Pick<Problem, 'errors' | 'retryAfterSeconds'> = {},
): FastifyReply {
  const body: Problem = {
    type: 'about:blank',
    title: TITLES[status] ?? 'Error',
    status,
    code,
    ...(extras.errors ? { errors: extras.errors } : {}),
    ...(extras.retryAfterSeconds !== undefined
      ? { retryAfterSeconds: extras.retryAfterSeconds }
      : {}),
  };
  if (extras.retryAfterSeconds !== undefined) {
    void reply.header('retry-after', String(extras.retryAfterSeconds));
  }
  return reply.code(status).type(PROBLEM_CONTENT_TYPE).send(body);
}
