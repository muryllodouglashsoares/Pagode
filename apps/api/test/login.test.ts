import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  USER_A,
  USER_B,
  bearer,
  createTestApp,
  registerUser,
  resetDb,
  spyHasher,
} from './helpers/app';

const login = (app: FastifyInstance, email: string, password: string) =>
  app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password } });

describe('login', () => {
  let app: FastifyInstance;
  const hasher = spyHasher();
  let now = new Date('2026-12-18T12:00:00Z');

  // App novo por teste: o contador de tentativas vive em memória na instância.
  beforeEach(async () => {
    await resetDb();
    now = new Date('2026-12-18T12:00:00Z');
    hasher.burned = 0;
    app = await createTestApp({ hasher, clock: () => new Date(now) });
  });
  afterEach(() => app.close());

  it('autentica com credenciais corretas (e-mail em qualquer caixa)', async () => {
    await registerUser(app);
    const res = await login(app, ' ANA@Example.com', USER_A.password);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.user.email).toBe(USER_A.email);
    const me = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: bearer(body.accessToken),
    });
    expect(me.statusCode).toBe(200);
  });

  it('senha errada e e-mail inexistente devolvem a MESMA resposta (RF-AUT-03)', async () => {
    await registerUser(app);
    const wrongPassword = await login(app, USER_A.email, 'senha totalmente errada');
    const unknownEmail = await login(app, 'ninguem@example.com', 'senha totalmente errada');
    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownEmail.statusCode).toBe(401);
    const strip = (r: typeof wrongPassword) => {
      const { ...b } = r.json();
      return b;
    };
    expect(strip(wrongPassword)).toEqual(strip(unknownEmail));
    expect(wrongPassword.json()).toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('executa hash fictício quando o e-mail não existe (tempo igualado)', async () => {
    await login(app, 'ninguem@example.com', 'qualquer senha longa');
    expect(hasher.burned).toBe(1);
  });

  it('conta desativada não entra e não se distingue de credencial inválida', async () => {
    await registerUser(app);
    const { prisma } = await import('./helpers/app');
    await prisma().user.update({
      where: { email: USER_A.email },
      data: { disabledAt: new Date() },
    });
    const res = await login(app, USER_A.email, USER_A.password);
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('INVALID_CREDENTIALS');
  });

  it('bloqueia após 5 falhas em 15 min, informa quanto falta e libera depois (RF-AUT-04)', async () => {
    await registerUser(app);
    for (let i = 0; i < 5; i++) {
      expect((await login(app, USER_A.email, 'errada errada errada')).statusCode).toBe(401);
    }
    // Mesmo com a senha CERTA, está bloqueado.
    const blocked = await login(app, USER_A.email, USER_A.password);
    expect(blocked.statusCode).toBe(429);
    const body = blocked.json();
    expect(body.code).toBe('TOO_MANY_ATTEMPTS');
    expect(body.retryAfterSeconds).toBeGreaterThan(0);
    expect(body.retryAfterSeconds).toBeLessThanOrEqual(900);
    expect(Number(blocked.headers['retry-after'])).toBe(body.retryAfterSeconds);

    // Outro e-mail não é afetado.
    await registerUser(app, USER_B);
    expect((await login(app, USER_B.email, USER_B.password)).statusCode).toBe(200);

    // Passada a janela, volta a funcionar.
    now = new Date(now.getTime() + 15 * 60 * 1000 + 1000);
    expect((await login(app, USER_A.email, USER_A.password)).statusCode).toBe(200);
  });

  it('login bem-sucedido zera o contador de falhas', async () => {
    await registerUser(app);
    for (let i = 0; i < 4; i++) await login(app, USER_A.email, 'errada errada errada');
    expect((await login(app, USER_A.email, USER_A.password)).statusCode).toBe(200);
    for (let i = 0; i < 4; i++) {
      expect((await login(app, USER_A.email, 'errada errada errada')).statusCode).toBe(401);
    }
  });

  it('valida a entrada (campos extras e ausentes) com 422', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: 'a@b.co', password: 'x', admin: true },
    });
    expect(res.statusCode).toBe(422);
  });
});
