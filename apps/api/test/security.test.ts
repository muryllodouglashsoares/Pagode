import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { LoginThrottle } from '../src/modules/auth/login-throttle';
import { ARGON2_PARAMS, createPasswordHasher } from '../src/shared/crypto/password';
import { generateRefreshToken, hashRefreshToken } from '../src/shared/crypto/tokens';
import { ConfigError, loadConfig } from '../src/config/env';
import { USER_A, bearer, captureLogs, createTestApp, resetDb } from './helpers/app';

describe('senhas (argon2id)', () => {
  const hasher = createPasswordHasher();
  it('gera argon2id em formato PHC com os parâmetros mínimos OWASP', async () => {
    const hash = await hasher.hash('uma senha qualquer');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).toContain(`m=${ARGON2_PARAMS.memoryCost},t=${ARGON2_PARAMS.timeCost},p=1`);
    expect(await hasher.verify(hash, 'uma senha qualquer')).toBe(true);
    expect(await hasher.verify(hash, 'outra senha')).toBe(false);
  });
  it('salt diferente a cada hash', async () => {
    expect(await hasher.hash('mesma senha longa')).not.toBe(await hasher.hash('mesma senha longa'));
  });
  it('hash malformado nunca autentica e não lança', async () => {
    expect(await hasher.verify('isto-nao-e-hash', 'x')).toBe(false);
  });
  it('detecta parâmetros antigos para re-hash no login', async () => {
    const weak = createPasswordHasher({ ...ARGON2_PARAMS, memoryCost: 8_192 });
    expect(hasher.needsRehash(await weak.hash('senha antiga longa'))).toBe(true);
    expect(hasher.needsRehash(await hasher.hash('senha nova longa'))).toBe(false);
  });
});

describe('tokens de refresh', () => {
  it('256 bits em base64url, únicos; hash SHA-256 determinístico de 32 bytes', () => {
    const a = generateRefreshToken();
    const b = generateRefreshToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(hashRefreshToken(a)).toHaveLength(32);
    expect(Buffer.from(hashRefreshToken(a)).equals(Buffer.from(hashRefreshToken(a)))).toBe(true);
  });
});

describe('LoginThrottle', () => {
  it('janela deslizante: bloqueia na 5ª falha, libera quando a mais antiga sai da janela', () => {
    let t = 0;
    const th = new LoginThrottle({ maxFailures: 5, windowMs: 900_000 }, () => new Date(t));
    for (let i = 0; i < 5; i++) {
      expect(th.check('k').blocked).toBe(false);
      th.recordFailure('k');
      t += 1000;
    }
    const c = th.check('k');
    expect(c.blocked).toBe(true);
    if (c.blocked) expect(c.retryAfterSeconds).toBe(895);
    t = 900_001;
    expect(th.check('k').blocked).toBe(false);
  });
  it('limita a memória (maxKeys)', () => {
    const th = new LoginThrottle({ maxFailures: 1, windowMs: 1e9, maxKeys: 3 }, () => new Date(0));
    for (let i = 0; i < 10; i++) th.recordFailure(`k${i}`);
    expect(th.check('k0').blocked).toBe(false); // despejada
    expect(th.check('k9').blocked).toBe(true);
  });
});

describe('configuração (falha rápida)', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    JWT_SECRET: 'f'.repeat(64),
  };
  it('aceita configuração válida com padrões do product-scope', () => {
    const c = loadConfig(base);
    expect(c.limits).toMatchObject({ loginMaxFailures: 5, registerPerHour: 5, userPerMinute: 120 });
    expect(c.host).toBe('127.0.0.1');
  });
  it('rejeita segredo ausente, curto ou de exemplo sem vazar valores', () => {
    for (const bad of [undefined, 'curto', 'troque-me-troque-me-troque-me-troque-me']) {
      try {
        loadConfig({ ...base, JWT_SECRET: bad as string });
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(ConfigError);
        expect((e as Error).message).toContain('JWT_SECRET');
        if (bad) expect((e as Error).message).not.toContain(bad);
      }
    }
  });
  it('rejeita DATABASE_URL inválida', () => {
    expect(() => loadConfig({ ...base, DATABASE_URL: 'mysql://x' })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ JWT_SECRET: base.JWT_SECRET })).toThrow(/DATABASE_URL/);
  });
});

describe('logs', () => {
  let app: FastifyInstance;
  afterEach(() => app?.close());

  it('mascaram senha, tokens e Authorization (security.md §6)', async () => {
    await resetDb();
    const logs = captureLogs();
    app = await createTestApp({ logStream: logs.stream, env: { LOG_LEVEL: 'trace' } });

    const reg = await app.inject({ method: 'POST', url: '/v1/auth/register', payload: USER_A });
    const t = reg.json();
    await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(t.accessToken) });
    await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refreshToken: t.refreshToken },
    });
    await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: USER_A.email, password: 'errada errada errada' },
    });

    const text = logs.text();
    expect(text.length).toBeGreaterThan(0);
    for (const secret of [USER_A.password, 'errada errada errada', t.accessToken, t.refreshToken]) {
      expect(text).not.toContain(secret);
    }
    expect(text).toContain('reqId');
    expect(text).toContain('auth.login.failure');
  });
});
