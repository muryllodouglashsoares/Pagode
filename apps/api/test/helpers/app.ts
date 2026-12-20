import { createHmac } from 'node:crypto';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app';
import type { BuildAppDeps } from '../../src/app';
import { loadConfig } from '../../src/config/env';
import type { AppConfig } from '../../src/config/env';
import { createPrismaClient } from '../../src/shared/db/client';
import type { Db } from '../../src/shared/db/client';
import { createPasswordHasher } from '../../src/shared/crypto/password';
import type { PasswordHasher } from '../../src/shared/crypto/password';

export const TEST_JWT_SECRET = process.env.JWT_SECRET ?? 'a'.repeat(64);

export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: process.env.DATABASE_URL_TEST ?? '',
    JWT_SECRET: TEST_JWT_SECRET,
    // Limites folgados por padrão: testes específicos reduzem o que precisam.
    RATE_LIMIT_REGISTER_PER_HOUR: '1000',
    RATE_LIMIT_PUBLIC_PER_MINUTE: '10000',
    RATE_LIMIT_USER_PER_MINUTE: '10000',
    ...overrides,
  });
}

let sharedPrisma: Db | undefined;
export const prisma = (): Db =>
  (sharedPrisma ??= createPrismaClient(process.env.DATABASE_URL_TEST ?? ''));

export async function resetDb(): Promise<void> {
  await prisma().session.deleteMany();
  await prisma().user.deleteMany();
}

export async function createTestApp(
  extra: Partial<BuildAppDeps> & { env?: Record<string, string> } = {},
): Promise<FastifyInstance> {
  const { env, ...deps } = extra;
  const app = await buildApp({ config: testConfig(env), prisma: prisma(), ...deps });
  await app.ready();
  return app;
}

export function captureLogs(): { stream: Writable; text: () => string } {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(String(chunk));
      cb();
    },
  });
  return { stream, text: () => chunks.join('') };
}

export const spyHasher = (): PasswordHasher & { burned: number } => {
  const real = createPasswordHasher();
  const spy = {
    ...real,
    burned: 0,
    async burn(p: string) {
      spy.burned += 1;
      await real.burn(p);
    },
  };
  return spy;
};

export const USER_A = {
  displayName: 'Ana Souza',
  email: 'ana@example.com',
  password: 'correct horse battery',
};
export const USER_B = {
  displayName: 'Bruno Lima',
  email: 'bruno@example.com',
  password: 'another long passphrase',
};

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; displayName: string; createdAt: string };
}

export async function registerUser(app: FastifyInstance, user = USER_A): Promise<Tokens> {
  const res = await app.inject({ method: 'POST', url: '/v1/auth/register', payload: user });
  if (res.statusCode !== 201) throw new Error(`register falhou: ${res.statusCode} ${res.body}`);
  return res.json<Tokens>();
}

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');

/** Monta um JWT à mão (para testar algoritmos e assinaturas indevidos). */
export function craftJwt(
  alg: 'HS256' | 'HS512' | 'none',
  payload: Record<string, unknown>,
  secret = TEST_JWT_SECRET,
): string {
  const head = b64({ alg, typ: 'JWT' });
  const body = b64(payload);
  if (alg === 'none') return `${head}.${body}.`;
  const sig = createHmac(alg === 'HS256' ? 'sha256' : 'sha512', secret)
    .update(`${head}.${body}`)
    .digest('base64url');
  return `${head}.${body}.${sig}`;
}
