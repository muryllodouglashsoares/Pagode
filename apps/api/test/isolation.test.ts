import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  USER_A,
  USER_B,
  bearer,
  craftJwt,
  createTestApp,
  prisma,
  registerUser,
  resetDb,
} from './helpers/app';

describe('isolamento entre usuários', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(() => app.close());
  beforeEach(resetDb);

  it('cada token enxerga somente a própria conta', async () => {
    const a = await registerUser(app, USER_A);
    const b = await registerUser(app, USER_B);
    const meA = await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(a.accessToken) });
    const meB = await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(b.accessToken) });
    expect(meA.json().user.email).toBe(USER_A.email);
    expect(meB.json().user.email).toBe(USER_B.email);
  });

  it('o userId vem do token: query, corpo e cabeçalhos com outro id são ignorados', async () => {
    const a = await registerUser(app, USER_A);
    const b = await registerUser(app, USER_B);
    const res = await app.inject({
      method: 'GET',
      url: `/v1/me?userId=${b.user.id}&id=${b.user.id}`,
      headers: { ...bearer(a.accessToken), 'x-user-id': b.user.id },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.id).toBe(a.user.id);
  });

  it('token com sub do usuário B mas sid da sessão de A é recusado', async () => {
    const a = await registerUser(app, USER_A);
    const b = await registerUser(app, USER_B);
    const sessionA = await prisma().session.findFirstOrThrow({ where: { userId: a.user.id } });
    const nowSec = Math.floor(Date.now() / 1000);
    const forged = craftJwt('HS256', {
      sub: b.user.id,
      sid: sessionA.id,
      iat: nowSec,
      exp: nowSec + 600,
    });
    const res = await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(forged) });
    expect(res.statusCode).toBe(401);
  });

  it('logout de A não afeta a sessão de B', async () => {
    const a = await registerUser(app, USER_A);
    const b = await registerUser(app, USER_B);
    await app.inject({ method: 'POST', url: '/v1/auth/logout', headers: bearer(a.accessToken) });
    const meB = await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(b.accessToken) });
    expect(meB.statusCode).toBe(200);
    const refreshB = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refreshToken: b.refreshToken },
    });
    expect(refreshB.statusCode).toBe(200);
  });

  it('reuso detectado em A não revoga sessões de B', async () => {
    const a = await registerUser(app, USER_A);
    const b = await registerUser(app, USER_B);
    const post = (t: string) =>
      app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: t } });
    await post(a.refreshToken);
    await post(a.refreshToken); // reuso
    const rowsB = await prisma().session.findMany({ where: { userId: b.user.id } });
    expect(rowsB.every((r) => r.revokedAt === null)).toBe(true);
  });

  it('cada usuário tem sessões e famílias próprias (cascata ao excluir a conta)', async () => {
    const a = await registerUser(app, USER_A);
    await registerUser(app, USER_B);
    await prisma().user.delete({ where: { id: a.user.id } });
    const remaining = await prisma().session.findMany();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.userId).not.toBe(a.user.id);
  });

  it('a rota autenticada tem limite por usuário, não por IP compartilhado', async () => {
    const limited = await createTestApp({ env: { RATE_LIMIT_USER_PER_MINUTE: '3' } });
    const a = await registerUser(limited, USER_A);
    const b = await registerUser(limited, USER_B);
    const get = (t: string) => limited.inject({ method: 'GET', url: '/v1/me', headers: bearer(t) });
    for (let i = 0; i < 3; i++) expect((await get(a.accessToken)).statusCode).toBe(200);
    const blockedA = await get(a.accessToken);
    expect(blockedA.statusCode).toBe(429);
    expect(blockedA.json().code).toBe('RATE_LIMITED');
    expect((await get(b.accessToken)).statusCode).toBe(200); // mesmo IP, outro usuário
    await limited.close();
  });
});
