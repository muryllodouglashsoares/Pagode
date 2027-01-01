import { z } from 'zod';

/** Enumerações de `data-model.md` §2. A ordem acompanha os enums do banco. */
export const CHECK_OUTCOMES = ['UP', 'DEGRADED', 'DOWN', 'UNKNOWN'] as const;
export const FAILURE_KINDS = [
  'DNS_FAILURE',
  'CONNECTION_REFUSED',
  'CONNECTION_RESET',
  'TIMEOUT',
  'TLS_ERROR',
  'UNEXPECTED_STATUS',
  'TOO_MANY_REDIRECTS',
  'TARGET_NOT_ALLOWED',
  'INTERNAL_ERROR',
] as const;
export const CHECK_REQUEST_STATUSES = [
  'PENDING',
  'RUNNING',
  'COMPLETED',
  'CANCELLED',
  'FAILED',
] as const;

/** Pedido que nenhum worker pegou dentro deste prazo deixa de valer. */
export const CHECK_PENDING_TTL_SECONDS = 5 * 60;
/** Execução sem desfecho após este prazo foi abandonada (o timeout máximo é 30 s). */
export const CHECK_RUNNING_TTL_SECONDS = 2 * 60;

/** Sem IP remoto nem detalhe técnico: esses ficam no servidor (security.md S-08). */
export const checkResultSchema = z.object({
  startedAt: z.string(),
  latencyMs: z.number().int().nonnegative().nullable(),
  outcome: z.enum(CHECK_OUTCOMES),
  failureKind: z.enum(FAILURE_KINDS).nullable(),
  httpStatus: z.number().int().nullable(),
  redirectCount: z.number().int().min(0).max(5),
});

export const checkSchema = z.object({
  id: z.uuid(),
  monitorId: z.uuid(),
  status: z.enum(CHECK_REQUEST_STATUSES),
  requestedAt: z.string(),
  finishedAt: z.string().nullable(),
  result: checkResultSchema.nullable(),
});

export const checkResponseSchema = z.object({ check: checkSchema });
/** A solicitação não aceita parâmetros: tudo vem do monitor persistido. */
export const requestCheckSchema = z.strictObject({});
export const checkIdSchema = z.uuid();

export type CheckOutcome = (typeof CHECK_OUTCOMES)[number];
export type FailureKind = (typeof FAILURE_KINDS)[number];
export type CheckResult = z.infer<typeof checkResultSchema>;
export type Check = z.infer<typeof checkSchema>;
