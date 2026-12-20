import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { USER_A, bearer, createTestApp, prisma, registerUser, resetDb } from './helpers/app';

describe('cadastro', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(() => app.close());
  beforeEach(resetDb);

  it('cria a conta, inicia sessão e nunca devolve hash nem campos internos', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/auth/register', payload: USER_A });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(
      ['accessToken', 'accessTokenExpiresIn', 'refreshToken', 'user'].sort(),
    );
    expect(Object.keys(body.user).sort()).toEqual(['createdAt', 'displayName', 'email', 'id']);
    expect(body.accessTokenExpiresIn).toBe(900);
    expect(body.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(res.body).not.toMatch(/argon2|password/i);
  });

  it('o token de acesso funciona em /v1/me', async () => {
    const { accessToken, user } = await registerUser(app);
    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(accessToken) });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({ user });
  });

  it('normaliza o e-mail: Ana@X.com e ana@x.com são a mesma conta (RF-AUT-02)', async () => {
    await registerUser(app, { ...USER_A, email: 'Ana@X.com ' });
    const again = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { ...USER_A, email: 'ana@x.com' },
    });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ code: 'EMAIL_ALREADY_REGISTERED' });
    expect(await prisma().user.count()).toBe(1);
  });

  it('valida por campo e não ecoa a senha (422)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { displayName: '', email: 'invalido', password: 'curta' },
    });
    expect(res.statusCode).toBe(422);
    const body = res.json();
    expect(body.code).toBe('VALIDATION_ERROR');
    expect(Object.keys(body.errors).sort()).toEqual(['displayName', 'email', 'password']);
    expect(res.body).not.toContain('curta');
  });

  it('rejeita campos extras (mass assignment) e corpo ausente', async () => {
    const extra = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { ...USER_A, id: '00000000-0000-4000-8000-000000000000', disabledAt: null },
    });
    expect(extra.statusCode).toBe(422);
    const empty = await app.inject({ method: 'POST', url: '/v1/auth/register' });
    expect(empty.statusCode).toBe(422);
  });

  it('rejeita JSON malformado, tipo de mídia errado e corpo acima de 64 KB', async () => {
    const bad = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      headers: { 'content-type': 'application/json' },
      payload: '{nope',
    });
    expect(bad.statusCode).toBe(400);
    const media = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      headers: { 'content-type': 'text/plain' },
      payload: 'x',
    });
    expect(media.statusCode).toBe(415);
    const big = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { ...USER_A, displayName: 'x'.repeat(70_000) },
    });
    expect(big.statusCode).toBe(413);
  });

  it('a senha é guardada como argon2id (PHC) e nunca em texto puro', async () => {
    await registerUser(app);
    const user = await prisma().user.findUniqueOrThrow({ where: { email: USER_A.email } });
    expect(user.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(user.passwordHash).not.toContain(USER_A.password);
  });

  it('limita cadastros por IP (5/hora por padrão) com 429 e Retry-After', async () => {
    const limited = await createTestApp({ env: { RATE_LIMIT_REGISTER_PER_HOUR: '2' } });
    const mk = (n: number) =>
      limited.inject({
        method: 'POST',
        url: '/v1/auth/register',
        payload: { ...USER_A, email: `u${n}@example.com` },
      });
    expect((await mk(1)).statusCode).toBe(201);
    expect((await mk(2)).statusCode).toBe(201);
    const blocked = await mk(3);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    await limited.close();
  });
});
