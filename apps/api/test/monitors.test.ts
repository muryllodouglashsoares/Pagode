import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { USER_B, bearer, createTestApp, prisma, registerUser, resetDb } from './helpers/app';
import type { Tokens } from './helpers/app';

const resolveHost = async (host: string) =>
  host === 'private.example.com' ? ['10.0.0.7'] : ['93.184.216.34'];

let app: FastifyInstance;
let a: Tokens;
let b: Tokens;

beforeAll(async () => {
  app = await createTestApp({
    resolveHost,
    env: { RATE_LIMIT_MONITOR_WRITE_PER_MINUTE: '10000', MAX_MONITORS_PER_USER: '3' },
  });
});
afterAll(async () => {
  await app.close();
  await prisma().$disconnect();
});
beforeEach(async () => {
  await resetDb();
  a = await registerUser(app);
  b = await registerUser(app, USER_B);
});

const valid = {
  name: 'API de pedidos',
  url: 'https://api.example.com/health',
  authorizationConfirmed: true,
};

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
const call = (method: Method, url: string, who: Tokens | null, payload?: object) =>
  app.inject({
    method,
    url,
    ...(who ? { headers: bearer(who.accessToken) } : {}),
    ...(payload ? { payload } : {}),
  });

async function create(who = a, extra: object = {}) {
  const res = await call('POST', '/v1/monitors', who, { ...valid, ...extra });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().monitor;
}

describe('criação', () => {
  it('persiste com os padrões, normaliza a URL e não expõe o dono', async () => {
    const monitor = await create(a, { url: 'HTTPS://API.Example.com:443/health#topo' });
    expect(monitor).toMatchObject({
      url: 'https://api.example.com/health',
      method: 'GET',
      intervalSeconds: 300,
      timeoutMs: 10000,
      expectedStatusMin: 200,
      expectedStatusMax: 299,
      followRedirects: true,
      isPaused: false,
      status: 'PENDING',
    });
    expect(monitor).not.toHaveProperty('userId');
    const row = await prisma().monitor.findUniqueOrThrow({ where: { id: monitor.id } });
    expect(row.userId).toBe(a.user.id);
    expect(row.authorizationConfirmedAt).toBeInstanceOf(Date);
  });

  it.each([
    [{ name: '  ' }, 'name'],
    [{ name: 'x'.repeat(81) }, 'name'],
    [{ url: 'ftp://example.com' }, 'url'],
    [{ url: 'http://127.0.0.1/' }, 'url'],
    [{ url: 'https://private.example.com/' }, 'url'],
    [{ url: 'https://example.com:8080/' }, 'url'],
    [{ url: 'https://u:p@example.com/' }, 'url'],
    [{ method: 'POST' }, 'method'],
    [{ intervalSeconds: 30 }, 'intervalSeconds'],
    [{ timeoutMs: 999 }, 'timeoutMs'],
    [{ timeoutMs: 30001 }, 'timeoutMs'],
    [{ expectedStatusMin: 99 }, 'expectedStatusMin'],
    [{ expectedStatusMin: 300, expectedStatusMax: 299 }, 'expectedStatusMax'],
    [{ authorizationConfirmed: false }, 'authorizationConfirmed'],
    [{ userId: '11111111-1111-4111-8111-111111111111' }, '_form'],
    [{ isPaused: true }, '_form'],
    [{ status: 'UP' }, '_form'],
  ])('rejeita %j no campo %s', async (extra, field) => {
    const res = await call('POST', '/v1/monitors', a, { ...valid, ...extra });
    expect(res.statusCode).toBe(422);
    expect(res.json().errors).toHaveProperty(String(field));
    expect(await prisma().monitor.count()).toBe(0);
  });

  it('respeita a cota por usuário, inclusive sob concorrência', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () => call('POST', '/v1/monitors', a, valid)),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 201, 201, 409, 409, 409]);
    expect(results.find((r) => r.statusCode === 409)?.json().code).toBe('MONITOR_LIMIT_REACHED');
    expect(await prisma().monitor.count({ where: { userId: a.user.id } })).toBe(3);
    await create(b); // a cota de um não afeta o outro
  });

  it('limita a taxa de criação e edição', async () => {
    const limited = await createTestApp({
      resolveHost,
      env: { RATE_LIMIT_MONITOR_WRITE_PER_MINUTE: '1' },
    });
    const post = () =>
      limited.inject({
        method: 'POST',
        url: '/v1/monitors',
        headers: bearer(a.accessToken),
        payload: valid,
      });
    expect((await post()).statusCode).toBe(201);
    expect((await post()).statusCode).toBe(429);
    await limited.close();
  });
});

describe('leitura', () => {
  it('lista só os próprios, com filtro por estado e total da cota', async () => {
    const first = await create();
    await create(a, { name: 'Segundo' });
    await create(b, { name: 'De outro' });
    await call('POST', `/v1/monitors/${first.id}/pause`, a);

    const all = (await call('GET', '/v1/monitors', a)).json();
    expect(all.items.map((m: { name: string }) => m.name)).toEqual(['Segundo', 'API de pedidos']);
    expect(all).toMatchObject({ total: 2, limit: 3 });
    const paused = (await call('GET', '/v1/monitors?state=paused', a)).json();
    expect(paused.items).toHaveLength(1);
    expect(paused.total).toBe(2);
    const active = (await call('GET', '/v1/monitors?state=active', a)).json();
    expect(active.items[0].name).toBe('Segundo');
    expect((await call('GET', `/v1/monitors?userId=${b.user.id}`, a)).statusCode).toBe(422);
  });

  it('consulta individual; id inexistente ou malformado é 404', async () => {
    const monitor = await create();
    expect((await call('GET', `/v1/monitors/${monitor.id}`, a)).json().monitor.id).toBe(monitor.id);
    for (const id of ['22222222-2222-4222-8222-222222222222', 'abc']) {
      expect((await call('GET', `/v1/monitors/${id}`, a)).statusCode).toBe(404);
    }
  });
});

describe('edição, pausa e exclusão', () => {
  it('atualiza campos e timestamps sem trocar o dono', async () => {
    const monitor = await create();
    const res = await call('PATCH', `/v1/monitors/${monitor.id}`, a, {
      name: 'Novo nome',
      intervalSeconds: 60,
    });
    const updated = res.json().monitor;
    expect(updated).toMatchObject({ name: 'Novo nome', intervalSeconds: 60 });
    expect(updated.createdAt).toBe(monitor.createdAt);
    expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(monitor.updatedAt));

    const owner = await call('PATCH', `/v1/monitors/${monitor.id}`, a, { userId: b.user.id });
    expect(owner.statusCode).toBe(422);
  });

  it('exige nova confirmação ao mudar a URL e revalida o destino', async () => {
    const monitor = await create();
    const url = `/v1/monitors/${monitor.id}`;
    const without = await call('PATCH', url, a, { url: 'https://other.example.com/' });
    expect(without.json().errors).toHaveProperty('authorizationConfirmed');
    const blocked = await call('PATCH', url, a, {
      url: 'http://169.254.169.254/',
      authorizationConfirmed: true,
    });
    expect(blocked.json().errors).toHaveProperty('url');
    const same = await call('PATCH', url, a, { url: monitor.url });
    expect(same.statusCode).toBe(200);
    const changed = await call('PATCH', url, a, {
      url: 'https://other.example.com/',
      authorizationConfirmed: true,
    });
    expect(changed.json().monitor.url).toBe('https://other.example.com/');
  });

  it('valida a faixa de status combinada com o valor atual', async () => {
    const monitor = await create();
    const res = await call('PATCH', `/v1/monitors/${monitor.id}`, a, { expectedStatusMin: 400 });
    expect(res.statusCode).toBe(422);
    expect(res.json().errors).toHaveProperty('expectedStatusMax');
    expect((await call('PATCH', `/v1/monitors/${monitor.id}`, a, {})).statusCode).toBe(422);
  });

  it('pausa e reativa; repetir a transição é 409', async () => {
    const monitor = await create();
    const url = `/v1/monitors/${monitor.id}`;
    expect((await call('POST', `${url}/resume`, a)).json().code).toBe('MONITOR_NOT_PAUSED');
    expect((await call('POST', `${url}/pause`, a)).json().monitor).toMatchObject({
      isPaused: true,
      status: 'PAUSED',
    });
    expect((await call('POST', `${url}/pause`, a)).json().code).toBe('MONITOR_ALREADY_PAUSED');
    expect((await call('POST', `${url}/resume`, a)).json().monitor.status).toBe('PENDING');
  });

  it('exclui com 204 e depois responde 404', async () => {
    const monitor = await create();
    expect((await call('DELETE', `/v1/monitors/${monitor.id}`, a)).statusCode).toBe(204);
    expect((await call('DELETE', `/v1/monitors/${monitor.id}`, a)).statusCode).toBe(404);
    expect(await prisma().monitor.count()).toBe(0);
  });
});

describe('autorização', () => {
  const routes: [Method, string, object?][] = [
    ['GET', ''],
    ['PATCH', '', { name: 'Invadido' }],
    ['DELETE', ''],
    ['POST', '/pause'],
    ['POST', '/resume'],
  ];

  it.each(routes)('B não alcança o monitor de A: %s %s', async (method, suffix, payload) => {
    const monitor = await create();
    const res = await call(method, `/v1/monitors/${monitor.id}${suffix}`, b, payload);
    expect(res.statusCode).toBe(404);
    const row = await prisma().monitor.findUniqueOrThrow({ where: { id: monitor.id } });
    expect(row).toMatchObject({ name: valid.name, isPaused: false, userId: a.user.id });
  });

  it('todas as rotas exigem sessão', async () => {
    const id = '22222222-2222-4222-8222-222222222222';
    for (const [method, suffix, payload] of [
      ...routes.map(([m, s, p]) => [m, `/${id}${s}`, p] as const),
      ['GET', '', undefined] as const,
      ['POST', '', valid] as const,
    ]) {
      const res = await call(method, `/v1/monitors${suffix}`, null, payload);
      expect(res.statusCode, `${method} ${suffix}`).toBe(401);
    }
  });

  it('excluir a conta remove os monitores (cascata)', async () => {
    await create();
    await prisma().user.delete({ where: { id: a.user.id } });
    expect(await prisma().monitor.count()).toBe(0);
  });
});
