import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { createPrismaClient } from '../src/shared/db/client';
import {
  USER_A,
  bearer,
  prisma,
  registerUser,
  resetDb,
  testConfig,
  createTestApp,
} from './helpers/app';

describe('persistência', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma().$disconnect();
  });

  it('dados sobrevivem a reinício da API e a uma nova conexão ao banco', async () => {
    const first = await createTestApp();
    const t = await registerUser(first);
    await first.close();

    // Nova instância da API com um CLIENTE NOVO do Prisma: nada fica em memória.
    const freshDb = createPrismaClient(process.env.DATABASE_URL_TEST ?? '');
    const second = await buildApp({ config: testConfig(), prisma: freshDb });
    await second.ready();

    const login = await second.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: USER_A.email, password: USER_A.password },
    });
    expect(login.statusCode).toBe(200);
    expect(login.json().user.id).toBe(t.user.id);

    // O access token emitido antes do reinício continua válido (mesmo segredo, sessão no banco).
    const me = await second.inject({
      method: 'GET',
      url: '/v1/me',
      headers: bearer(t.accessToken),
    });
    expect(me.statusCode).toBe(200);
    // O refresh emitido antes do reinício continua válido.
    const refreshed = await second.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refreshToken: t.refreshToken },
    });
    expect(refreshed.statusCode).toBe(200);

    await second.close();
    await freshDb.$disconnect();
  });

  it('o refresh token nunca é gravado: só o SHA-256 de 32 bytes', async () => {
    const app = await createTestApp();
    const t = await registerUser(app);
    const rows = await prisma().$queryRaw<{ refresh_token_hash: Buffer; len: number }[]>`
      SELECT refresh_token_hash, octet_length(refresh_token_hash) AS len FROM sessions`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.len).toBe(32);
    expect(Buffer.from(rows[0]!.refresh_token_hash).toString('utf8')).not.toContain(t.refreshToken);
    await app.close();
  });

  it('constraints do banco protegem a integridade além da aplicação', async () => {
    const run = (sql: string) => prisma().$executeRawUnsafe(sql);
    // e-mail precisa estar normalizado
    await expect(
      run(`INSERT INTO users (email, password_hash, display_name) VALUES ('Ana@X.com','h','Ana')`),
    ).rejects.toThrow();
    // nome não pode ser vazio
    await expect(
      run(`INSERT INTO users (email, password_hash, display_name) VALUES ('a@x.com','h','   ')`),
    ).rejects.toThrow();
    // e-mail único
    await run(
      `INSERT INTO users (email, password_hash, display_name) VALUES ('a@x.com','h','Ana')`,
    );
    await expect(
      run(`INSERT INTO users (email, password_hash, display_name) VALUES ('a@x.com','h','Ana2')`),
    ).rejects.toThrow();
  });

  it('o papel da API não tem DDL nem acesso de superusuário (menor privilégio)', async () => {
    await expect(prisma().$executeRawUnsafe('CREATE TABLE intruso (id int)')).rejects.toThrow();
    const [role] = await prisma().$queryRaw<{ rolsuper: boolean; rolcreatedb: boolean }[]>`
      SELECT rolsuper, rolcreatedb FROM pg_roles WHERE rolname = current_user`;
    expect(role).toEqual({ rolsuper: false, rolcreatedb: false });
  });

  it('timestamps usam timestamptz (UTC) — RNF-10', async () => {
    const cols = await prisma().$queryRaw<{ table_name: string; data_type: string }[]>`
      SELECT table_name, data_type FROM information_schema.columns
      WHERE table_schema='public' AND column_name LIKE '%\_at' ESCAPE '\'`;
    expect(cols.length).toBeGreaterThan(0);
    expect(cols.every((c) => c.data_type === 'timestamp with time zone')).toBe(true);
  });
});
