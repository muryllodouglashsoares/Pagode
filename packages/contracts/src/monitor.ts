import { z } from 'zod';
import {
  HTTP_STATUS_MAX,
  HTTP_STATUS_MIN,
  INTERVAL_OPTIONS,
  MONITOR_DEFAULTS,
  MONITOR_NAME_MAX,
  MONITOR_URL_MAX,
  TIMEOUT_MAX_MS,
  TIMEOUT_MIN_MS,
} from './monitor-constants';

const codePoints = (value: string): number => Array.from(value).length;
// eslint-disable-next-line no-control-regex -- rejeitar caracteres de controle é o objetivo
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
// eslint-disable-next-line no-control-regex
const FORBIDDEN_IN_URL = /[\u0000-\u0020\u007f\\]/;

export const monitorNameSchema = z
  .string({ error: 'Informe um nome.' })
  .trim()
  .min(1, { error: 'Informe um nome.' })
  .refine((v) => codePoints(v) <= MONITOR_NAME_MAX, {
    error: `Use até ${MONITOR_NAME_MAX} caracteres.`,
  })
  .refine((v) => !CONTROL_CHARS.test(v), { error: 'O nome tem caracteres não permitidos.' });

/**
 * Validação SINTÁTICA da URL e normalização pelo parser WHATWG (security.md S-01).
 * A política de destino (portas, IPs, DNS) é do backend: `destination-policy.ts`.
 */
export const monitorUrlSchema = z
  .string({ error: 'Informe a URL.' })
  .trim()
  .min(1, { error: 'Informe a URL.' })
  .max(MONITOR_URL_MAX, { error: 'Esta URL é longa demais.' })
  .transform((value, ctx) => {
    const reject = (message: string) => {
      ctx.addIssue({ code: 'custom', message });
      return z.NEVER;
    };
    if (FORBIDDEN_IN_URL.test(value)) return reject('A URL tem espaços ou caracteres inválidos.');
    if (!/^https?:\/\//i.test(value))
      return reject('A URL precisa começar com http:// ou https://.');
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return reject('Informe uma URL válida.');
    }
    if (url.username || url.password) return reject('Remova o usuário e a senha da URL.');
    url.hash = ''; // o fragmento nunca é enviado ao servidor
    if (url.href.length > MONITOR_URL_MAX) return reject('Esta URL é longa demais.');
    return url.href;
  });

const methodSchema = z.literal('GET', { error: 'Somente GET é aceito.' });
const intervalSchema = z.literal(INTERVAL_OPTIONS, { error: 'Escolha um intervalo da lista.' });
const timeoutError = `Use de ${TIMEOUT_MIN_MS / 1000} a ${TIMEOUT_MAX_MS / 1000} segundos.`;
const timeoutSchema = z
  .number({ error: timeoutError })
  .int({ error: timeoutError })
  .min(TIMEOUT_MIN_MS, { error: timeoutError })
  .max(TIMEOUT_MAX_MS, { error: timeoutError });
const statusError = `Use um status de ${HTTP_STATUS_MIN} a ${HTTP_STATUS_MAX}.`;
const statusSchema = z
  .number({ error: statusError })
  .int({ error: statusError })
  .min(HTTP_STATUS_MIN, { error: statusError })
  .max(HTTP_STATUS_MAX, { error: statusError });
const confirmationSchema = z.literal(true, {
  error: 'Confirme que você tem autorização para monitorar este endereço.',
});

export const STATUS_RANGE_MESSAGE = 'O status final precisa ser igual ou maior que o inicial.';

export const createMonitorSchema = z
  .strictObject({
    name: monitorNameSchema,
    url: monitorUrlSchema,
    method: methodSchema.default('GET'),
    intervalSeconds: intervalSchema.default(MONITOR_DEFAULTS.intervalSeconds),
    timeoutMs: timeoutSchema.default(MONITOR_DEFAULTS.timeoutMs),
    expectedStatusMin: statusSchema.default(MONITOR_DEFAULTS.expectedStatusMin),
    expectedStatusMax: statusSchema.default(MONITOR_DEFAULTS.expectedStatusMax),
    followRedirects: z.boolean().default(MONITOR_DEFAULTS.followRedirects),
    authorizationConfirmed: confirmationSchema,
  })
  .refine((v) => v.expectedStatusMin <= v.expectedStatusMax, {
    path: ['expectedStatusMax'],
    error: STATUS_RANGE_MESSAGE,
  });

export const updateMonitorSchema = z
  .strictObject({
    name: monitorNameSchema.optional(),
    url: monitorUrlSchema.optional(),
    method: methodSchema.optional(),
    intervalSeconds: intervalSchema.optional(),
    timeoutMs: timeoutSchema.optional(),
    expectedStatusMin: statusSchema.optional(),
    expectedStatusMax: statusSchema.optional(),
    followRedirects: z.boolean().optional(),
    /** Obrigatório quando a URL muda (RN-03). */
    authorizationConfirmed: confirmationSchema.optional(),
  })
  .refine((v) => Object.keys(v).some((k) => k !== 'authorizationConfirmed'), {
    error: 'Nada para alterar.',
  });

export const monitorIdSchema = z.uuid();

export const MONITOR_STATE_FILTERS = ['all', 'active', 'paused'] as const;
export const listMonitorsQuerySchema = z.strictObject({
  state: z.enum(MONITOR_STATE_FILTERS).default('all'),
});

/** Resposta da API: tolera (e descarta) campos novos, para não quebrar apps já instalados. */
export const monitorSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  url: z.string(),
  method: z.literal('GET'),
  intervalSeconds: z.number().int(),
  timeoutMs: z.number().int(),
  expectedStatusMin: z.number().int(),
  expectedStatusMax: z.number().int(),
  followRedirects: z.boolean(),
  isPaused: z.boolean(),
  /** Até a Fase 3 não há verificações: só "aguardando a primeira" ou "pausado". */
  status: z.enum(['PENDING', 'PAUSED']),
  authorizationConfirmedAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const monitorResponseSchema = z.object({ monitor: monitorSchema });
export const monitorListResponseSchema = z.object({
  items: z.array(monitorSchema),
  /** Total de monitores do usuário, independente do filtro (para a cota). */
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
});

export type CreateMonitorInput = z.input<typeof createMonitorSchema>;
export type CreateMonitorData = z.output<typeof createMonitorSchema>;
export type UpdateMonitorInput = z.input<typeof updateMonitorSchema>;
export type UpdateMonitorData = z.output<typeof updateMonitorSchema>;
export type Monitor = z.infer<typeof monitorSchema>;
export type MonitorList = z.infer<typeof monitorListResponseSchema>;
export type MonitorStateFilter = (typeof MONITOR_STATE_FILTERS)[number];
