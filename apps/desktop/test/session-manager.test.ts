import { describe, expect, it } from 'vitest';
import { SessionManager } from '../src/main/session-manager';
import { MemoryStore, RT, USER, json, makeApi, problem } from './helpers';
import type { Handler } from './helpers';

const auth = (n: number) => ({
  user: USER,
  accessToken: `access-${n}`,
  refreshToken: RT(n),
  accessTokenExpiresIn: 900,
});
const log = { warn: () => {} };

function setup(handler: Handler, store = new MemoryStore()) {
  const { api, calls } = makeApi(handler);
  const sm = new SessionManager(api, store, log);
  return { sm, store, calls };
}
const path = (u: string) => new URL(u).pathname;

describe('SessionManager', () => {
  it('login: guarda o refresh no cofre e devolve ao renderer SÓ o usuário (sem tokens)', async () => {
    const { sm, store } = setup(() => json(auth(1)));
    const res = await sm.login({ email: 'ana@example.com', password: 'x' });
    expect(res).toEqual({ ok: true, data: { user: USER } });
    expect(JSON.stringify(res)).not.toMatch(/access-1|r{10}/);
    expect(store.token).toBe(RT(1));
  });

  it('login/cadastro inválidos repassam o erro da API e não criam sessão', async () => {
    const { sm, store } = setup(() => problem(401, { code: 'INVALID_CREDENTIALS' }));
    const res = await sm.login({ email: 'a@b.co', password: 'x' });
    expect(res).toMatchObject({ ok: false, error: { code: 'INVALID_CREDENTIALS' } });
    expect(store.token).toBeNull();
    expect(await sm.getSession()).toEqual({ ok: true, data: null });
  });

  it('getSession sem nada guardado = sem sessão (null), sem chamar a API', async () => {
    const { sm, calls } = setup(() => json({}));
    expect(await sm.getSession()).toEqual({ ok: true, data: null });
    expect(calls).toHaveLength(0);
  });

  it('restaura a sessão na abertura: renova com o refresh guardado e busca /v1/me', async () => {
    const store = new MemoryStore();
    store.token = RT(7);
    const { sm, calls } = setup((url, init) => {
      if (path(url) === '/v1/auth/refresh') {
        expect(JSON.parse(String(init.body)).refreshToken).toBe(RT(7));
        return json({ accessToken: 'access-8', refreshToken: RT(8), accessTokenExpiresIn: 900 });
      }
      return json({ user: USER });
    }, store);
    expect(await sm.getSession()).toEqual({ ok: true, data: { user: USER } });
    expect(calls.map((c) => path(c.url))).toEqual(['/v1/auth/refresh', '/v1/me']);
    expect(store.token).toBe(RT(8)); // rotação persistida
  });

  it('401 no acesso → renova uma vez → repete a requisição', async () => {
    let meCalls = 0;
    const { sm, calls } = setup((url) => {
      if (path(url) === '/v1/auth/login') return json(auth(1));
      if (path(url) === '/v1/auth/refresh')
        return json({ accessToken: 'access-2', refreshToken: RT(2), accessTokenExpiresIn: 900 });
      meCalls += 1;
      return meCalls === 1 ? problem(401, { code: 'UNAUTHENTICATED' }) : json({ user: USER });
    });
    await sm.login({ email: 'a@b.co', password: 'x' });
    expect(await sm.getSession()).toEqual({ ok: true, data: { user: USER } });
    expect(calls.map((c) => path(c.url))).toEqual([
      '/v1/auth/login',
      '/v1/me',
      '/v1/auth/refresh',
      '/v1/me',
    ]);
    expect((calls[3]!.init.headers as Record<string, string>).authorization).toBe(
      'Bearer access-2',
    );
  });

  it('renovação em single-flight: várias chamadas simultâneas, UM refresh', async () => {
    const store = new MemoryStore();
    store.token = RT(1);
    let refreshes = 0;
    const { sm } = setup(async (url) => {
      if (path(url) === '/v1/auth/refresh') {
        refreshes += 1;
        await new Promise((r) => setTimeout(r, 20));
        return json({ accessToken: 'access-2', refreshToken: RT(2), accessTokenExpiresIn: 900 });
      }
      return json({ user: USER });
    }, store);
    const results = await Promise.all([sm.getSession(), sm.getSession(), sm.getSession()]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(refreshes).toBe(1);
  });

  it('refresh recusado encerra a sessão local e avisa "sessão expirou"', async () => {
    const store = new MemoryStore();
    store.token = RT(1);
    const { sm } = setup(() => problem(401, { code: 'SESSION_EXPIRED' }), store);
    const res = await sm.getSession();
    expect(res).toMatchObject({
      ok: false,
      error: { code: 'SESSION_EXPIRED', message: 'Sua sessão expirou. Entre de novo.' },
    });
    expect(store.token).toBeNull();
    expect(await sm.getSession()).toEqual({ ok: true, data: null });
  });

  it('reuso detectado no servidor (SESSION_REVOKED) também limpa tudo', async () => {
    const store = new MemoryStore();
    store.token = RT(1);
    const { sm } = setup(() => problem(401, { code: 'SESSION_REVOKED' }), store);
    expect(await sm.getSession()).toMatchObject({ ok: false, error: { code: 'SESSION_REVOKED' } });
    expect(store.token).toBeNull();
  });

  it('sem rede na abertura NÃO apaga o token guardado e permite tentar de novo', async () => {
    const store = new MemoryStore();
    store.token = RT(1);
    let online = false;
    const { sm } = setup((url) => {
      if (!online) throw new TypeError('fetch failed');
      return path(url) === '/v1/auth/refresh'
        ? json({ accessToken: 'a', refreshToken: RT(2), accessTokenExpiresIn: 900 })
        : json({ user: USER });
    }, store);
    expect(await sm.getSession()).toMatchObject({ ok: false, error: { code: 'NETWORK_ERROR' } });
    expect(store.token).toBe(RT(1));
    online = true;
    expect(await sm.getSession()).toEqual({ ok: true, data: { user: USER } });
  });

  it('401 mesmo após renovar encerra a sessão (SESSION_EXPIRED)', async () => {
    const { sm, store } = setup((url) => {
      if (path(url) === '/v1/auth/login') return json(auth(1));
      if (path(url) === '/v1/auth/refresh')
        return json({ accessToken: 'a2', refreshToken: RT(2), accessTokenExpiresIn: 900 });
      return problem(401, { code: 'UNAUTHENTICATED' });
    });
    await sm.login({ email: 'a@b.co', password: 'x' });
    expect(await sm.getSession()).toMatchObject({ ok: false, error: { code: 'SESSION_EXPIRED' } });
    expect(store.token).toBeNull();
  });

  it('logout: revoga no servidor (com o Bearer) e limpa o local', async () => {
    const { sm, store, calls } = setup((url) =>
      path(url) === '/v1/auth/login' ? json(auth(1)) : new Response(null, { status: 204 }),
    );
    await sm.login({ email: 'a@b.co', password: 'x' });
    expect(await sm.logout()).toEqual({ ok: true, data: undefined });
    const last = calls.at(-1)!;
    expect(path(last.url)).toBe('/v1/auth/logout');
    expect((last.init.headers as Record<string, string>).authorization).toBe('Bearer access-1');
    expect(store.token).toBeNull();
    expect(await sm.getSession()).toEqual({ ok: true, data: null });
  });

  it('logout sem rede ainda limpa o armazenamento local', async () => {
    let down = false;
    const { sm, store } = setup((url) => {
      if (down) throw new TypeError('fetch failed');
      return path(url) === '/v1/auth/login' ? json(auth(1)) : json({});
    });
    await sm.login({ email: 'a@b.co', password: 'x' });
    down = true;
    expect(await sm.logout()).toEqual({ ok: true, data: undefined });
    expect(store.token).toBeNull();
  });

  it('armazenamento inseguro: não persiste e informa que não há cofre', async () => {
    const store = new MemoryStore();
    store.secure = false;
    const { sm } = setup(() => json(auth(1)), store);
    expect(sm.isSecureStorageAvailable()).toBe(false);
    await sm.login({ email: 'a@b.co', password: 'x' });
    expect(store.token).toBeNull();
    // Em memória a sessão continua válida durante a execução.
  });
});
