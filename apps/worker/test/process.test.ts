import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import { createPrismaClient } from '@pagode/api/db';
import type { Db } from '@pagode/api/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadWorkerConfig } from '../src/config';

const url = process.env.DATABASE_URL_TEST ?? '';
let db: Db;
const children: ChildProcess[] = [];

beforeAll(async () => {
  db = createPrismaClient(url);
  await db.user.deleteMany();
});
afterAll(async () => {
  for (const child of children) child.kill('SIGKILL');
  await db.user.deleteMany();
  await db.$disconnect();
});

function startWorker() {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: resolve(import.meta.dirname, '..'),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      DATABASE_URL: url,
      WORKER_POLL_INTERVAL_MS: '200',
    },
  });
  children.push(child);
  let output = '';
  child.stdout.on('data', (chunk) => (output += String(chunk)));
  child.stderr.on('data', (chunk) => (output += String(chunk)));
  return {
    child,
    output: () => output,
    exited: new Promise<number | null>((done) => child.on('exit', (code) => done(code))),
    ready: () => expect.poll(() => output, { timeout: 15_000 }).toContain('worker iniciado'),
  };
}

describe('processo independente', () => {
  it('sobe sem a API, atende o pedido, encerra limpo e o resultado sobrevive', async () => {
    const user = await db.user.create({
      data: { email: 'proc@example.com', passwordHash: 'x', displayName: 'P' },
    });
    // Destino bloqueado, gravado direto no banco: nenhuma saída de rede no teste.
    const monitor = await db.monitor.create({
      data: {
        userId: user.id,
        name: 'interno',
        url: 'http://127.0.0.1/admin?token=segredo',
        authorizationConfirmedAt: new Date(),
      },
    });
    await db.checkRequest.create({ data: { monitorId: monitor.id } });

    const worker = startWorker();
    await worker.ready();
    await expect
      .poll(() => db.checkResult.count({ where: { monitorId: monitor.id } }), { timeout: 10_000 })
      .toBe(1);
    await expect.poll(worker.output).toContain('verificação concluída');
    worker.child.kill('SIGTERM');
    expect(await worker.exited).toBe(0);
    expect(worker.output()).toContain('"host":"127.0.0.1"');
    expect(worker.output()).not.toContain('segredo');

    const again = startWorker();
    await again.ready();
    await new Promise((done) => setTimeout(done, 600));
    again.child.kill('SIGTERM');
    expect(await again.exited).toBe(0);
    const rows = await db.checkResult.findMany({ where: { monitorId: monitor.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ failureKind: 'TARGET_NOT_ALLOWED', remoteIp: null });
  });

  it('recusa configuração inválida citando só o nome da variável', () => {
    expect(() => loadWorkerConfig({ DATABASE_URL: 'mysql://u:senha@h/db' })).toThrow(
      /DATABASE_URL: deve ser/,
    );
    expect(() =>
      loadWorkerConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@db.example/x' }),
    ).toThrow(/sslmode/);
    expect(loadWorkerConfig({ DATABASE_URL: url })).toMatchObject({ concurrency: 10 });
  });
});
