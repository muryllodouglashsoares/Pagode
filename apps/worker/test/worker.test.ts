import { createPrismaClient } from '@pagode/api/db';
import { pino } from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bearer, createTestApp, prisma, registerUser, resetDb } from '../../api/test/helpers/app';
import type { ExecutionDeps } from '../src/check/execute-check';
import { CheckQueue } from '../src/persistence/check-queue';
import type { ClaimedRequest } from '../src/persistence/check-queue';
import { Runner } from '../src/runner';
import { closedPort, closeServers, publicDns, PUBLIC_IP, serve, toLocal } from './helpers';

const log = pino({ level: 'silent' });
let app: Awaited<ReturnType<typeof createTestApp>>;
let token: string;

beforeAll(async () => {
  app = await createTestApp({ resolveHost: publicDns });
});
afterAll(async () => {
  await app.close();
  await prisma().$disconnect();
});
beforeEach(async () => {
  await resetDb();
  token = (await registerUser(app)).accessToken;
});
afterEach(closeServers);

async function createMonitor(name = 'API', path = '/health'): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/monitors',
    headers: bearer(token),
    payload: { name, url: `http://api.example.com${path}`, authorizationConfirmed: true },
  });
  return res.json<{ monitor: { id: string } }>().monitor.id;
}

const post = (monitorId: string) =>
  app.inject({ method: 'POST', url: `/v1/monitors/${monitorId}/checks`, headers: bearer(token) });

async function requestCheck(monitorId: string): Promise<string> {
  const res = await post(monitorId);
  expect(res.statusCode).toBe(202);
  return res.json<{ check: { id: string } }>().check.id;
}

const getCheck = async (monitorId: string, id: string) =>
  (
    await app.inject({
      method: 'GET',
      url: `/v1/monitors/${monitorId}/checks/${id}`,
      headers: bearer(token),
    })
  ).json<{ check: Record<string, unknown> }>().check;

const runner = (execution: ExecutionDeps, queue = new CheckQueue(prisma()), concurrency = 10) =>
  new Runner({ queue, concurrency, pollIntervalMs: 200, log, execution });

const local = (port: number): ExecutionDeps => ({ resolveHost: publicDns, dial: toLocal(port) });

async function drain(r: Runner): Promise<number> {
  const claimed = await r.runOnce();
  await r.idle();
  return claimed;
}

const results = () => prisma().checkResult.findMany({ orderBy: { id: 'asc' } });

describe('pedido → worker → resultado', () => {
  it('persiste o sucesso e o devolve pela API, sem IP nem detalhe técnico', async () => {
    const port = await serve((_req, res) => res.end());
    const monitorId = await createMonitor();
    const checkId = await requestCheck(monitorId);
    expect(await results()).toHaveLength(0); // a API não executa nada

    expect(await drain(runner(local(port)))).toBe(1);

    const check = await getCheck(monitorId, checkId);
    expect(check).toMatchObject({
      status: 'COMPLETED',
      result: { outcome: 'UP', failureKind: null, httpStatus: 200, redirectCount: 0 },
    });
    expect(JSON.stringify(check)).not.toMatch(/remoteIp|errorDetail|93\.184/);

    // Outra conexão, como um processo reiniciado.
    const fresh = createPrismaClient(process.env.DATABASE_URL_TEST ?? '');
    const [row] = await fresh.checkResult.findMany();
    await fresh.$disconnect();
    expect(row).toMatchObject({ monitorId, remoteIp: PUBLIC_IP, outcome: 'UP' });
    expect(row?.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('persiste a falha no monitor certo', async () => {
    const port = await serve((req, res) => res.writeHead(req.url === '/ok' ? 200 : 500).end());
    const good = await createMonitor('boa', '/ok');
    const bad = await createMonitor('ruim', '/erro');
    await requestCheck(good);
    await requestCheck(bad);
    await drain(runner(local(port)));

    const rows = await results();
    expect(rows.find((r) => r.monitorId === good)).toMatchObject({ outcome: 'UP' });
    expect(rows.find((r) => r.monitorId === bad)).toMatchObject({
      outcome: 'DOWN',
      failureKind: 'UNEXPECTED_STATUS',
      httpStatus: 500,
      errorDetail: 'Status fora do esperado',
    });
  });

  it('usa a configuração gravada no momento da execução', async () => {
    const port = await serve((_req, res) => res.writeHead(204).end());
    const monitorId = await createMonitor();
    await requestCheck(monitorId);
    await prisma().monitor.update({
      where: { id: monitorId },
      data: { expectedStatusMin: 200, expectedStatusMax: 200 },
    });
    await drain(runner(local(port)));
    expect((await results())[0]).toMatchObject({ failureKind: 'UNEXPECTED_STATUS' });
  });

  it('monitor pausado depois do pedido não é executado', async () => {
    let hits = 0;
    const port = await serve((_req, res) => {
      hits += 1;
      res.end();
    });
    const monitorId = await createMonitor();
    const checkId = await requestCheck(monitorId);
    await prisma().monitor.update({ where: { id: monitorId }, data: { isPaused: true } });
    await drain(runner(local(port)));

    expect(await getCheck(monitorId, checkId)).toMatchObject({ status: 'CANCELLED', result: null });
    expect(hits).toBe(0);
    expect(await results()).toHaveLength(0);
  });

  it('monitor excluído durante a execução não deixa registro', async () => {
    const monitorId = await createMonitor();
    const port = await serve((_req, res) => {
      void prisma()
        .monitor.delete({ where: { id: monitorId } })
        .then(() => res.end());
    });
    await requestCheck(monitorId);
    await drain(runner(local(port)));
    expect(await results()).toHaveLength(0);
    expect(await prisma().checkRequest.count()).toBe(0);
  });

  it('o banco garante a integridade', async () => {
    const data = { startedAt: new Date(), outcome: 'UP' as const };
    await expect(
      prisma().checkResult.create({ data: { ...data, monitorId: crypto.randomUUID() } }),
    ).rejects.toThrow();
    const monitorId = await createMonitor();
    await expect(
      prisma().checkResult.create({ data: { ...data, monitorId, failureKind: 'TIMEOUT' } }),
    ).rejects.toThrow();

    const port = await serve((_req, res) => res.end());
    await requestCheck(monitorId);
    await drain(runner(local(port)));
    await prisma().monitor.delete({ where: { id: monitorId } });
    expect(await results()).toHaveLength(0);
    expect(await prisma().checkRequest.count()).toBe(0);
  });
});

describe('concorrência e resiliência', () => {
  async function requestMany(count: number) {
    for (let i = 0; i < count; i++) await requestCheck(await createMonitor(`m${i}`));
  }

  it('respeita o limite de verificações simultâneas', async () => {
    let active = 0;
    let peak = 0;
    const port = await serve((_req, res) => {
      peak = Math.max(peak, ++active);
      setTimeout(() => {
        active -= 1;
        res.end();
      }, 80);
    });
    await requestMany(5);
    const r = runner(local(port), new CheckQueue(prisma()), 2);
    expect(await drain(r)).toBe(2);
    while ((await drain(r)) > 0);
    expect(peak).toBe(2);
    expect(await results()).toHaveLength(5);
  });

  it('dois workers não executam o mesmo pedido', async () => {
    let hits = 0;
    const port = await serve((_req, res) => {
      hits += 1;
      res.end();
    });
    await requestMany(6);
    const claimed = await Promise.all([drain(runner(local(port))), drain(runner(local(port)))]);
    expect(claimed[0] + claimed[1]).toBe(6);
    expect(hits).toBe(6);
    expect(await results()).toHaveLength(6);
  });

  it('uma verificação com defeito não derruba as outras', async () => {
    const port = await serve((_req, res) => res.end());
    await requestCheck(await createMonitor('ok'));
    const broken = await createMonitor('quebrada', '/x');
    await requestCheck(broken);
    class Faulty extends CheckQueue {
      override loadMonitor(id: string) {
        return id === broken ? Promise.reject(new Error('defeito')) : super.loadMonitor(id);
      }
    }
    await drain(runner(local(port), new Faulty(prisma())));
    expect(await results()).toHaveLength(1);
    expect(await prisma().checkRequest.findUnique({ where: { monitorId: broken } })).toMatchObject({
      status: 'FAILED',
      resultId: null,
    });
  });

  it('falha ao gravar desfaz a transação: nada fica marcado como concluído', async () => {
    const monitorId = await createMonitor();
    await requestCheck(monitorId);
    const queue = new CheckQueue(prisma());
    const [claimed] = await queue.claim(1);
    await expect(
      queue.complete(claimed as ClaimedRequest, {
        startedAt: new Date(),
        latencyMs: 1,
        outcome: 'UP',
        failureKind: null,
        httpStatus: 200,
        redirectCount: 9, // viola o CHECK do banco
        remoteIp: null,
        errorDetail: null,
      }),
    ).rejects.toThrow();
    expect(await prisma().checkRequest.findUnique({ where: { monitorId } })).toMatchObject({
      status: 'RUNNING',
      resultId: null,
    });
    expect(await results()).toHaveLength(0);
  });

  it('pedidos vencidos ou abandonados viram FAILED e não são executados', async () => {
    const waiting = await createMonitor('parado');
    const dead = await createMonitor('abandonado');
    await requestCheck(waiting);
    await requestCheck(dead);
    await prisma().$executeRaw`
      UPDATE "check_requests" SET "requested_at" = now() - interval '1 hour'
      WHERE "monitor_id" = ${waiting}::uuid`;
    await prisma().$executeRaw`
      UPDATE "check_requests" SET "status" = 'RUNNING', "started_at" = now() - interval '1 hour'
      WHERE "monitor_id" = ${dead}::uuid`;

    expect(await drain(runner(local(await closedPort())))).toBe(0);
    const rows = await prisma().checkRequest.findMany();
    expect(rows.map((r) => r.status)).toEqual(['FAILED', 'FAILED']);
    expect(await results()).toHaveLength(0);
    await requestCheck(dead); // e o monitor volta a aceitar pedidos
  });

  it('o laço sobrevive a uma falha do banco e processa depois', async () => {
    const port = await serve((_req, res) => res.end());
    const monitorId = await createMonitor();
    const checkId = await requestCheck(monitorId);
    let failures = 1;
    class Flaky extends CheckQueue {
      override expireStale() {
        return failures-- > 0 ? Promise.reject(new Error('banco fora')) : super.expireStale();
      }
    }
    const r = runner(local(port), new Flaky(prisma()));
    r.start();
    await expect
      .poll(async () => (await getCheck(monitorId, checkId)).status, { timeout: 5000 })
      .toBe('COMPLETED');
    await r.stop(1000);
  });

  it('no encerramento, interrompe o que passar do prazo sem inventar resultado', async () => {
    let arrived: () => void;
    const requested = new Promise<void>((resolve) => (arrived = resolve));
    const port = await serve(() => arrived());
    const monitorId = await createMonitor();
    const checkId = await requestCheck(monitorId);
    const r = runner(local(port));
    await r.runOnce();
    await requested;
    await r.stop(50);
    expect(await getCheck(monitorId, checkId)).toMatchObject({ status: 'FAILED', result: null });
    expect(await results()).toHaveLength(0);
  });
});
