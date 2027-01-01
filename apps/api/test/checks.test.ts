import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bearer, createTestApp, prisma, registerUser, resetDb, USER_B } from './helpers/app';

const resolveHost = async () => ['93.184.216.34'];
let app: FastifyInstance;
let token: string;
let monitorId: string;

async function createMonitor(target: FastifyInstance, auth: string): Promise<string> {
  const res = await target.inject({
    method: 'POST',
    url: '/v1/monitors',
    headers: bearer(auth),
    payload: { name: 'API', url: 'https://api.example.com/', authorizationConfirmed: true },
  });
  return res.json<{ monitor: { id: string } }>().monitor.id;
}

beforeAll(async () => {
  app = await createTestApp({ resolveHost });
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await resetDb();
  token = (await registerUser(app)).accessToken;
  monitorId = await createMonitor(app, token);
});

const post = (auth = token, id = monitorId, payload?: object) =>
  app.inject({
    method: 'POST',
    url: `/v1/monitors/${id}/checks`,
    headers: auth ? bearer(auth) : {},
    ...(payload ? { payload } : {}),
  });
const get = (checkId: string, auth = token, id = monitorId) =>
  app.inject({ method: 'GET', url: `/v1/monitors/${id}/checks/${checkId}`, headers: bearer(auth) });

describe('solicitação de verificação', () => {
  it('só registra o pedido (202)', async () => {
    const res = await post();
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({
      check: { monitorId, status: 'PENDING', finishedAt: null, result: null },
    });
    expect(await prisma().checkResult.count()).toBe(0);
    expect((await get(res.json().check.id)).statusCode).toBe(200);
  });

  it('exige sessão', async () => {
    expect((await post('')).statusCode).toBe(401);
  });

  it('outro usuário recebe 404 ao pedir e ao consultar', async () => {
    const checkId = (await post()).json().check.id as string;
    const other = (await registerUser(app, USER_B)).accessToken;
    expect((await post(other)).statusCode).toBe(404);
    expect((await get(checkId, other)).statusCode).toBe(404);
    // nem usando um monitor próprio como caminho
    const own = await createMonitor(app, other);
    expect((await get(checkId, other, own)).statusCode).toBe(404);
  });

  it('não aceita URL, userId ou qualquer outro parâmetro', async () => {
    for (const payload of [{ url: 'http://10.0.0.1/' }, { userId: monitorId }]) {
      expect((await post(token, monitorId, payload)).statusCode).toBe(422);
    }
    expect(await prisma().checkRequest.count()).toBe(0);
  });

  it('monitor inexistente ou ID malformado: 404', async () => {
    expect((await post(token, crypto.randomUUID())).statusCode).toBe(404);
    expect((await post(token, 'abc')).statusCode).toBe(404);
    expect((await get('abc')).statusCode).toBe(404);
  });

  it('monitor pausado: 409', async () => {
    await prisma().monitor.update({ where: { id: monitorId }, data: { isPaused: true } });
    const res = await post();
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'MONITOR_PAUSED' });
  });

  it('uma verificação por monitor de cada vez, mesmo em pedidos simultâneos', async () => {
    const all = await Promise.all([post(), post(), post(), post()]);
    expect(all.map((r) => r.statusCode).sort()).toEqual([202, 409, 409, 409]);
    expect(all.find((r) => r.statusCode === 409)?.json()).toMatchObject({
      code: 'CHECK_IN_PROGRESS',
    });
  });

  it('depois de concluído ou vencido, um novo pedido substitui o anterior', async () => {
    const first = (await post()).json().check.id as string;
    await prisma().checkRequest.update({ where: { monitorId }, data: { status: 'COMPLETED' } });
    const second = await post();
    expect(second.statusCode).toBe(202);
    expect((await get(first)).statusCode).toBe(404);

    await prisma().$executeRaw`
      UPDATE "check_requests" SET "requested_at" = now() - interval '1 hour'`;
    expect((await post()).statusCode).toBe(202);
    expect(await prisma().checkRequest.count()).toBe(1);
  });

  it('tem limite próprio de pedidos por minuto', async () => {
    const strict = await createTestApp({
      resolveHost,
      env: { RATE_LIMIT_MONITOR_CHECK_PER_MINUTE: '2' },
    });
    const call = () =>
      strict.inject({
        method: 'POST',
        url: `/v1/monitors/${monitorId}/checks`,
        headers: bearer(token),
      });
    expect((await call()).statusCode).toBe(202);
    expect((await call()).statusCode).toBe(409);
    expect((await call()).statusCode).toBe(429);
    await strict.close();
  });
});
