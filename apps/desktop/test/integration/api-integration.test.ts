import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiClient } from '../../src/main/api-client';
import { SessionManager } from '../../src/main/session-manager';
import { MemoryStore } from '../helpers';

/**
 * Integração REAL: sobe a API (Fastify + Prisma) como processo filho contra o banco de testes
 * e usa o mesmo ApiClient/SessionManager que o app usa. Requer PostgreSQL (docker compose up -d).
 */
const root = resolve(import.meta.dirname, '../../../..');
const apiDir = resolve(root, 'apps/api');
if (existsSync(resolve(root, '.env'))) process.loadEnvFile(resolve(root, '.env'));

const freePort = () =>
  new Promise<number>((res, rej) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => res(port));
    });
    s.on('error', rej);
  });

let port = 0;
let child: ChildProcess | null = null;
const baseUrl = () => `http://127.0.0.1:${port}`;

async function startApi(): Promise<void> {
  child = spawn('node', ['--import', 'tsx', 'src/server.ts'], {
    cwd: apiDir,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      HOST: '127.0.0.1',
      PORT: String(port),
      DATABASE_URL: process.env.DATABASE_URL_TEST ?? '',
      RATE_LIMIT_REGISTER_PER_HOUR: '1000',
      RATE_LIMIT_PUBLIC_PER_MINUTE: '10000',
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 150; i++) {
    try {
      if ((await fetch(`${baseUrl()}/health`)).ok) return;
    } catch {
      /* ainda subindo */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('API não subiu a tempo');
}

async function stopApi(): Promise<void> {
  if (!child) return;
  const c = child;
  child = null;
  await new Promise<void>((r) => {
    c.once('exit', () => r());
    c.kill('SIGTERM');
  });
}

const makeManager = (store = new MemoryStore()) => ({
  store,
  sm: new SessionManager(
    new ApiClient({
      baseUrl: baseUrl(),
      fetch: globalThis.fetch,
      clientVersion: '0.1.0',
      platform: 'linux',
      retryDelaysMs: [10, 10],
    }),
    store,
    { warn: () => {} },
  ),
});

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const newUser = () => ({
  displayName: 'Pessoa Teste',
  email: `t-${uniq()}@example.com`,
  password: 'uma-senha-bem-longa-123',
});

beforeAll(async () => {
  const { default: setup } = await import('../../../api/test/global-setup');
  await setup(); // recria o esquema do banco de testes a partir das migrações
  port = await freePort();
  await startApi();
});
afterAll(stopApi);

describe('desktop ↔ API real', () => {
  it('cadastro: sessão criada, renderer recebe só o usuário e o refresh vai ao cofre', async () => {
    const { sm, store } = makeManager();
    const u = newUser();
    const res = await sm.register(u);
    expect(res.ok).toBe(true);
    expect(JSON.stringify(res)).not.toMatch(/accessToken|refreshToken|argon2|password/);
    expect(res.ok && res.data.user.email).toBe(u.email);
    expect(store.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await sm.getSession()).toMatchObject({ ok: true, data: { user: { email: u.email } } });
  });

  it('reabrir o app: restaura a sessão com o token guardado e rotaciona o refresh', async () => {
    const first = makeManager();
    const u = newUser();
    await first.sm.register(u);
    const before = first.store.token;

    const reopened = makeManager(first.store); // novo processo, mesmo cofre
    const res = await reopened.sm.getSession();
    expect(res).toMatchObject({ ok: true, data: { user: { email: u.email } } });
    expect(first.store.token).not.toBe(before);
  });

  it('login inválido: mensagem uniforme pt-BR para senha errada e e-mail inexistente', async () => {
    const { sm } = makeManager();
    const u = newUser();
    await makeManager().sm.register(u);
    const wrong = await sm.login({ email: u.email, password: 'senha totalmente errada' });
    const ghost = await sm.login({
      email: `ninguem-${uniq()}@example.com`,
      password: 'senha totalmente errada',
    });
    expect(wrong).toEqual(ghost);
    expect(wrong).toMatchObject({
      ok: false,
      error: { code: 'INVALID_CREDENTIALS', message: 'E-mail ou senha incorretos.' },
    });
  });

  it('cadastro duplicado e senha fraca chegam como erros da API mapeados', async () => {
    const u = newUser();
    await makeManager().sm.register(u);
    expect(await makeManager().sm.register(u)).toMatchObject({
      ok: false,
      error: { code: 'EMAIL_ALREADY_REGISTERED' },
    });
    const weak = await makeManager().sm.register({ ...newUser(), password: 'curta' });
    expect(weak).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_ERROR', fieldErrors: { password: expect.any(String) } },
    });
  });

  it('5 falhas bloqueiam o login e o app recebe quanto tempo falta', async () => {
    const u = newUser();
    await makeManager().sm.register(u);
    const { sm } = makeManager();
    for (let i = 0; i < 5; i++)
      await sm.login({ email: u.email, password: 'errada errada errada' });
    const blocked = await sm.login({ email: u.email, password: u.password });
    expect(blocked).toMatchObject({ ok: false, error: { code: 'TOO_MANY_ATTEMPTS' } });
    expect(!blocked.ok && blocked.error.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('logout revoga no servidor: o refresh antigo deixa de funcionar', async () => {
    const a = makeManager();
    await a.sm.register(newUser());
    const stolen = a.store.token!;
    expect(await a.sm.logout()).toEqual({ ok: true, data: undefined });
    expect(a.store.token).toBeNull();

    const attacker = new MemoryStore();
    attacker.token = stolen;
    const res = await makeManager(attacker).sm.getSession();
    expect(res).toMatchObject({ ok: false, error: { code: 'SESSION_REVOKED' } });
  });

  it('reuso de refresh antigo derruba a sessão legítima também (família revogada)', async () => {
    const legit = makeManager();
    await legit.sm.register(newUser());
    const t0 = legit.store.token!;
    await makeManager(legit.store).sm.getSession(); // reabre o app: rotaciona t0 → t1

    const attackerStore = new MemoryStore();
    attackerStore.token = t0; // token já usado
    expect(await makeManager(attackerStore).sm.getSession()).toMatchObject({
      ok: false,
      error: { code: 'SESSION_REVOKED' },
    });

    // A sessão legítima (t1) foi revogada junto.
    expect(await makeManager(legit.store).sm.getSession()).toMatchObject({
      ok: false,
      error: { code: expect.stringMatching(/SESSION_/) },
    });
  });

  it('vários computadores: logout de um não derruba o outro', async () => {
    const u = newUser();
    const pc1 = makeManager();
    await pc1.sm.register(u);
    const pc2 = makeManager();
    await pc2.sm.login({ email: u.email, password: u.password });
    await pc1.sm.logout();
    expect(await pc2.sm.getSession()).toMatchObject({
      ok: true,
      data: { user: { email: u.email } },
    });
  });

  it('isolamento: cada gerenciador enxerga só a própria conta', async () => {
    const a = makeManager();
    const b = makeManager();
    const ua = newUser();
    const ub = newUser();
    await a.sm.register(ua);
    await b.sm.register(ub);
    const ra = await a.sm.getSession();
    const rb = await b.sm.getSession();
    expect(ra.ok && ra.data?.user.email).toBe(ua.email);
    expect(rb.ok && rb.data?.user.email).toBe(ub.email);
  });

  it('API fora do ar: erro de rede sem apagar o token; ao voltar, a sessão é restaurada', async () => {
    const a = makeManager();
    const u = newUser();
    await a.sm.register(u);
    const reopened = makeManager(a.store);
    const kept = a.store.token;

    await stopApi();
    const down = await reopened.sm.getSession();
    expect(down).toMatchObject({
      ok: false,
      error: { code: expect.stringMatching(/NETWORK_ERROR|TIMEOUT/) },
    });
    expect(a.store.token).toBe(kept);

    await startApi(); // mesma porta
    expect(await reopened.sm.getSession()).toMatchObject({
      ok: true,
      data: { user: { email: u.email } },
    });
  });
});
