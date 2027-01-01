import { usesTlsOrIsLocal } from '@pagode/api/db';
import { z } from 'zod';

const int = (def: number, min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).default(def);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z
    .string()
    .refine((v) => /^postgres(ql)?:\/\//.test(v), 'deve ser uma URL postgresql://'),
  DATABASE_POOL_MAX: int(5, 1, 100),
  /** Verificações simultâneas (product-scope.md §11). */
  WORKER_CONCURRENCY: int(10, 1, 50),
  WORKER_POLL_INTERVAL_MS: int(2000, 200, 60_000),
});

export interface WorkerConfig {
  logLevel: string;
  databaseUrl: string;
  databasePoolMax: number;
  concurrency: number;
  pollIntervalMs: number;
}

export class ConfigError extends Error {
  constructor(problems: string[]) {
    super(`Configuração inválida:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

/** Valida na subida; a mensagem cita só os NOMES das variáveis (security.md §6). */
export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  }
  const e = parsed.data;
  if (e.NODE_ENV === 'production' && !usesTlsOrIsLocal(e.DATABASE_URL)) {
    throw new ConfigError(['DATABASE_URL: banco remoto exige sslmode=require ou verify-full']);
  }
  return {
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    databasePoolMax: e.DATABASE_POOL_MAX,
    concurrency: e.WORKER_CONCURRENCY,
    pollIntervalMs: e.WORKER_POLL_INTERVAL_MS,
  };
}
