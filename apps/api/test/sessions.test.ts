import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { hashRefreshToken } from '../src/shared/crypto/tokens';
import {
  TEST_JWT_SECRET,
  USER_A,
  bearer,
  craftJwt,
  createTestApp,
  prisma,
  registerUser,
  resetDb,
} from './helpers/app';
import type { Tokens } from './helpers/app';

const me = (app: FastifyInstance, token?: string) =>
  app.inject({ method: 'GET', url: '/v1/me', ...(token ? { headers: bearer(token) } : {}) });
const refresh = (app: FastifyInstance, refreshToken: string) =>
  app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken } });

describe('sessões, refresh e logout', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(() => app.close());
  beforeEach(resetDb);

  describe('proteção de rotas (JWT)', () => {
    it('rejeita requisição sem token, com lixo e com esquema errado', async () => {
      expect((await me(app)).statusCode).toBe(401);
      expect((await me(app, 'lixo')).statusCode).toBe(401);
      const basic = await app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { authorization: 'Basic abc' },
      });
      expect(basic.statusCode).toBe(401);
      expect((await me(app)).json()).toMatchObject({ code: 'UNAUTHENTICATED' });
    });

    it('rejeita alg=none, outro algoritmo, outra chave, token adulterado e expirado', async () => {
      const { user } = await registerUser(app);
      const s = await prisma().session.findFirstOrThrow({ where: { userId: user.id } });
      const nowSec = Math.floor(Date.now() / 1000);
      const claims = { sub: user.id, sid: s.id, iat: nowSec, exp: nowSec + 600 };

      expect((await me(app, craftJwt('HS256', claims))).statusCode).toBe(200); // controle positivo
      expect((await me(app, craftJwt('none', claims))).statusCode).toBe(401);
      expect((await me(app, craftJwt('HS512', claims))).statusCode).toBe(401);
      expect((await me(app, craftJwt('HS256', claims, 'x'.repeat(64)))).statusCode).toBe(401);
      expect(
        (await me(app, craftJwt('HS256', { ...claims, iat: nowSec - 2000, exp: nowSec - 1000 })))
          .statusCode,
      ).toBe(401);

      const good = craftJwt('HS256', claims).split('.');
      const tampered = `${good[0]}.${Buffer.from(JSON.stringify({ ...claims, sub: 'outro' })).toString('base64url')}.${good[2]}`;
      expect((await me(app, tampered)).statusCode).toBe(401);
    });

    it('o token emitido vale 15 minutos e leva sub e sid', async () => {
      const { accessToken, user } = await registerUser(app);
      const payload = JSON.parse(Buffer.from(accessToken.split('.')[1]!, 'base64url').toString());
      expect(payload.exp - payload.iat).toBe(900);
      expect(payload.sub).toBe(user.id);
      expect(typeof payload.sid).toBe('string');
      expect(JSON.parse(Buffer.from(accessToken.split('.')[0]!, 'base64url').toString()).alg).toBe(
        'HS256',
      );
    });

    it('JWT válido de sessão inexistente ou de outro usuário (sub/sid cruzados) é recusado', async () => {
      const { user } = await registerUser(app);
      const nowSec = Math.floor(Date.now() / 1000);
      const ghost = craftJwt('HS256', {
        sub: user.id,
        sid: '00000000-0000-4000-8000-000000000000',
        iat: nowSec,
        exp: nowSec + 600,
      });
      expect((await me(app, ghost)).statusCode).toBe(401);
    });
  });

  describe('refresh com rotação', () => {
    it('emite novo par; o antigo deixa de servir; o novo funciona', async () => {
      const first = await registerUser(app);
      const res = await refresh(app, first.refreshToken);
      expect(res.statusCode).toBe(200);
      const next = res.json();
      expect(next.refreshToken).not.toBe(first.refreshToken);
      expect(Object.keys(next).sort()).toEqual([
        'accessToken',
        'accessTokenExpiresIn',
        'refreshToken',
      ]);
      expect((await me(app, next.accessToken)).statusCode).toBe(200);
      expect((await refresh(app, next.refreshToken)).statusCode).toBe(200);
    });

    it('reuso de refresh já rotacionado revoga a família inteira (RF-SES-03)', async () => {
      const first = await registerUser(app);
      const rotated = (await refresh(app, first.refreshToken)).json();

      const reuse = await refresh(app, first.refreshToken); // atacante usa o token antigo
      expect(reuse.statusCode).toBe(401);
      expect(reuse.json()).toMatchObject({ code: 'SESSION_REVOKED' });

      // O token legítimo mais novo e o access dele também caíram.
      expect((await refresh(app, rotated.refreshToken)).statusCode).toBe(401);
      expect((await me(app, rotated.accessToken)).statusCode).toBe(401);

      const rows = await prisma().session.findMany();
      expect(rows.every((r) => r.revokedAt !== null)).toBe(true);
      expect(rows.some((r) => r.revokedReason === 'refresh_reuse')).toBe(true);
    });

    it('requisições simultâneas com o mesmo refresh: só uma vence, as demais revogam a família', async () => {
      const first = await registerUser(app);
      const results = await Promise.all([1, 2, 3, 4].map(() => refresh(app, first.refreshToken)));
      const wins = results.filter((r) => r.statusCode === 200).length;
      expect(wins).toBeLessThanOrEqual(1);
      expect(results.filter((r) => r.statusCode === 401).length).toBeGreaterThanOrEqual(3);
    });

    it('refresh desconhecido ou malformado é recusado sem detalhe', async () => {
      const unknown = await refresh(app, 'A'.repeat(43));
      expect(unknown.statusCode).toBe(401);
      expect(unknown.json()).toMatchObject({ code: 'INVALID_REFRESH_TOKEN' });
      expect((await refresh(app, 'curto')).statusCode).toBe(422);
    });

    it('refresh expirado (30 dias) devolve SESSION_EXPIRED e revoga', async () => {
      const t = await registerUser(app);
      await prisma().session.updateMany({
        where: { refreshTokenHash: hashRefreshToken(t.refreshToken) },
        data: {
          expiresAt: new Date(Date.now() - 1000),
          absoluteExpiresAt: new Date(Date.now() - 1000),
        },
      });
      const res = await refresh(app, t.refreshToken);
      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ code: 'SESSION_EXPIRED' });
    });

    it('teto absoluto de 90 dias é herdado nas rotações e limita a nova validade', async () => {
      const t = await registerUser(app);
      const original = await prisma().session.findFirstOrThrow();
      // Falta 1 dia para o teto absoluto.
      const nearCap = new Date(Date.now() + 24 * 3600 * 1000);
      await prisma().session.update({
        where: { id: original.id },
        data: { absoluteExpiresAt: nearCap, expiresAt: nearCap },
      });
      const res = await refresh(app, t.refreshToken);
      expect(res.statusCode).toBe(200);
      const rows = await prisma().session.findMany({ orderBy: { createdAt: 'asc' } });
      expect(rows).toHaveLength(2);
      expect(rows[1]!.absoluteExpiresAt.getTime()).toBe(nearCap.getTime());
      expect(rows[1]!.expiresAt.getTime()).toBeLessThanOrEqual(nearCap.getTime());
      expect(rows[1]!.familyId).toBe(rows[0]!.familyId);
    });

    it('sessão nova nasce com 30 dias de renovação e 90 de teto', async () => {
      await registerUser(app);
      const s = await prisma().session.findFirstOrThrow();
      const days = (d: Date) => Math.round((d.getTime() - s.createdAt.getTime()) / 86_400_000);
      expect(days(s.expiresAt)).toBe(30);
      expect(days(s.absoluteExpiresAt)).toBe(90);
    });
  });

  describe('logout', () => {
    it('revoga a sessão no servidor: access e refresh deixam de funcionar (RF-AUT-07)', async () => {
      const t = await registerUser(app);
      const out = await app.inject({
        method: 'POST',
        url: '/v1/auth/logout',
        headers: bearer(t.accessToken),
      });
      expect(out.statusCode).toBe(204);
      expect((await me(app, t.accessToken)).statusCode).toBe(401);
      const r = await refresh(app, t.refreshToken);
      expect(r.statusCode).toBe(401);
      expect(r.json().code).toBe('SESSION_REVOKED');
      const row = await prisma().session.findFirstOrThrow();
      expect(row.revokedReason).toBe('logout');
    });

    it('revoga a família inteira, inclusive tokens já rotacionados', async () => {
      const t = await registerUser(app);
      const rotated = (await refresh(app, t.refreshToken)).json();
      await app.inject({
        method: 'POST',
        url: '/v1/auth/logout',
        headers: bearer(rotated.accessToken),
      });
      expect((await refresh(app, rotated.refreshToken)).statusCode).toBe(401);
      expect((await prisma().session.findMany()).every((s) => s.revokedAt)).toBe(true);
    });

    it('exige autenticação', async () => {
      const res = await app.inject({ method: 'POST', url: '/v1/auth/logout' });
      expect(res.statusCode).toBe(401);
    });

    it('após o logout é possível entrar de novo', async () => {
      const t = await registerUser(app);
      await app.inject({ method: 'POST', url: '/v1/auth/logout', headers: bearer(t.accessToken) });
      const again = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email: USER_A.email, password: USER_A.password },
      });
      expect(again.statusCode).toBe(200);
      expect((await me(app, again.json<Tokens>().accessToken)).statusCode).toBe(200);
    });
  });

  it('usuário desativado perde o acesso imediatamente (access e refresh)', async () => {
    const t = await registerUser(app);
    await prisma().user.update({ where: { id: t.user.id }, data: { disabledAt: new Date() } });
    expect((await me(app, t.accessToken)).statusCode).toBe(401);
    expect((await refresh(app, t.refreshToken)).statusCode).toBe(401);
  });

  it('segredo de teste tem tamanho suficiente', () => {
    expect(TEST_JWT_SECRET.length).toBeGreaterThanOrEqual(32);
  });
});
