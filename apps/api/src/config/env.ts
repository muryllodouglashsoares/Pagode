import { z } from 'zod';

const WEAK_SECRET = /troque|change.?me|changeme|secret|password|example/i;

/** `false`, `true` (só fora de produção) ou o NÚMERO de proxies confiáveis à frente da API. */
const trustProxy = z
  .string()
  .default('false')
  .refine((v) => /^(true|false|[0-9]|10)$/.test(v), 'use false ou o número de proxies (0 a 10)')
  .transform((v) => (v === 'true' || v === 'false' ? v === 'true' : Number(v)));

const LOCAL_DB_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Em produção, banco remoto só com TLS. */
function usesTlsOrIsLocal(value: string): boolean {
  try {
    const url = new URL(value);
    if (LOCAL_DB_HOSTS.has(url.hostname)) return true;
    return ['require', 'verify-ca', 'verify-full'].includes(url.searchParams.get('sslmode') ?? '');
  } catch {
    return false;
  }
}

const intFromEnv = (def: number, min = 1) => z.coerce.number().int().min(min).default(def);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: intFromEnv(3333).pipe(z.number().max(65535)),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: trustProxy,
  DATABASE_URL: z
    .string()
    .refine((v) => /^postgres(ql)?:\/\//.test(v), 'deve ser uma URL postgresql://'),
  DATABASE_POOL_MAX: intFromEnv(10).pipe(z.number().max(100)),
  /** Menor versão do desktop aceita; vazio = sem bloqueio. */
  MIN_CLIENT_VERSION: z
    .string()
    .regex(/^(\d+\.\d+\.\d+)?$/, 'use o formato 1.2.3')
    .optional(),
  JWT_SECRET: z
    .string()
    .min(32, 'deve ter pelo menos 32 caracteres (256 bits)')
    .refine((v) => !WEAK_SECRET.test(v), 'parece um valor de exemplo; gere um segredo aleatório'),
  // Limites (product-scope.md §11) — ajustáveis por configuração (P-08).
  RATE_LIMIT_LOGIN_MAX_FAILURES: intFromEnv(5),
  RATE_LIMIT_LOGIN_WINDOW_SECONDS: intFromEnv(15 * 60),
  RATE_LIMIT_REGISTER_PER_HOUR: intFromEnv(5),
  RATE_LIMIT_PUBLIC_PER_MINUTE: intFromEnv(60),
  RATE_LIMIT_USER_PER_MINUTE: intFromEnv(120),
  RATE_LIMIT_MONITOR_WRITE_PER_MINUTE: intFromEnv(20),
  MAX_MONITORS_PER_USER: intFromEnv(20).pipe(z.number().max(100)),
});

export interface AppConfig {
  env: 'development' | 'test' | 'production';
  isProduction: boolean;
  host: string;
  port: number;
  logLevel: string;
  trustProxy: boolean | number;
  databaseUrl: string;
  databasePoolMax: number;
  minClientVersion: string | undefined;
  jwtSecret: string;
  limits: {
    loginMaxFailures: number;
    loginWindowSeconds: number;
    registerPerHour: number;
    publicPerMinute: number;
    userPerMinute: number;
    monitorWritesPerMinute: number;
    monitorsPerUser: number;
  };
}

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Configuração inválida:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

/**
 * Valida as variáveis de ambiente na subida (falha rápida). A mensagem lista
 * apenas os NOMES das variáveis problemáticas, nunca seus valores (security.md §6).
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`),
    );
  }
  const e = parsed.data;
  if (e.NODE_ENV === 'production') {
    const problems: string[] = [];
    if (e.TRUST_PROXY === true) {
      problems.push('TRUST_PROXY: em produção use o número de proxies (true permite forjar o IP)');
    }
    if (!usesTlsOrIsLocal(e.DATABASE_URL)) {
      problems.push('DATABASE_URL: banco remoto exige sslmode=require ou verify-full');
    }
    if (problems.length > 0) throw new ConfigError(problems);
  }
  return {
    env: e.NODE_ENV,
    isProduction: e.NODE_ENV === 'production',
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    trustProxy: e.TRUST_PROXY,
    databaseUrl: e.DATABASE_URL,
    databasePoolMax: e.DATABASE_POOL_MAX,
    minClientVersion: e.MIN_CLIENT_VERSION || undefined,
    jwtSecret: e.JWT_SECRET,
    limits: {
      loginMaxFailures: e.RATE_LIMIT_LOGIN_MAX_FAILURES,
      loginWindowSeconds: e.RATE_LIMIT_LOGIN_WINDOW_SECONDS,
      registerPerHour: e.RATE_LIMIT_REGISTER_PER_HOUR,
      publicPerMinute: e.RATE_LIMIT_PUBLIC_PER_MINUTE,
      userPerMinute: e.RATE_LIMIT_USER_PER_MINUTE,
      monitorWritesPerMinute: e.RATE_LIMIT_MONITOR_WRITE_PER_MINUTE,
      monitorsPerUser: e.MAX_MONITORS_PER_USER,
    },
  };
}
