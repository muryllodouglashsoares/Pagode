import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { json, makeApi, problem } from './helpers';

const okSchema = z.object({ hello: z.string() });
const get = { method: 'GET', path: '/v1/x', schema: okSchema } as const;
const post = { method: 'POST', path: '/v1/x', body: { a: 1 }, schema: okSchema } as const;

describe('ApiClient', () => {
  it('envia cabeçalhos do cliente e o token; URL base fixa', async () => {
    const { api, calls } = makeApi(() => json({ hello: 'oi' }));
    const res = await api.request({ ...get, accessToken: 'tok' });
    expect(res).toEqual({ ok: true, data: { hello: 'oi' } });
    const h = calls[0]!.init.headers as Record<string, string>;
    expect(calls[0]!.url).toBe('http://api.test/v1/x');
    expect(h.authorization).toBe('Bearer tok');
    expect(h['x-pagode-client']).toBe('0.1.0');
    expect(calls[0]!.init.redirect).toBe('error');
    expect(calls[0]!.init.credentials).toBe('omit');
  });

  it('GET: 2 retentativas com espera 0,5 s e 1,5 s para falha de rede', async () => {
    let n = 0;
    const { api, calls, sleeps } = makeApi(() => {
      n += 1;
      if (n < 3) throw new TypeError('fetch failed');
      return json({ hello: 'enfim' });
    });
    const res = await api.request(get);
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([500, 1500]);
  });

  it.each([502, 503, 504])(
    'GET: retenta em %i e desiste depois de 3 tentativas',
    async (status) => {
      const { api, calls } = makeApi(() => problem(status, { code: 'SERVICE_UNAVAILABLE' }));
      const res = await api.request(get);
      expect(calls).toHaveLength(3);
      expect(res).toMatchObject({ ok: false, error: { code: 'SERVICE_UNAVAILABLE' } });
    },
  );

  it('NUNCA retenta operações que alteram estado (POST)', async () => {
    const { api, calls, sleeps } = makeApi(() => {
      throw new TypeError('fetch failed');
    });
    const res = await api.request(post);
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
    expect(res).toMatchObject({ ok: false, error: { code: 'NETWORK_ERROR' } });
    const r503 = makeApi(() => problem(503, { code: 'SERVICE_UNAVAILABLE' }));
    await r503.api.request(post);
    expect(r503.calls).toHaveLength(1);
  });

  it('não retenta erros do cliente (4xx)', async () => {
    const { api, calls } = makeApi(() => problem(401, { code: 'UNAUTHENTICATED' }));
    const res = await api.request(get);
    expect(calls).toHaveLength(1);
    expect(res).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
  });

  it('timeout vira TIMEOUT', async () => {
    const { api } = makeApi(() => {
      throw Object.assign(new Error('x'), { name: 'TimeoutError' });
    });
    const res = await api.request(post);
    expect(res).toMatchObject({ ok: false, error: { code: 'TIMEOUT' } });
  });

  it('traduz problem+json em Result com mensagem LOCAL (pt-BR), campos e retryAfter', async () => {
    const { api } = makeApi(() =>
      problem(429, {
        code: 'TOO_MANY_ATTEMPTS',
        retryAfterSeconds: 120,
        detail: 'ip 10.0.0.9 interno',
      }),
    );
    const res = await api.request(post);
    expect(res).toEqual({
      ok: false,
      error: {
        code: 'TOO_MANY_ATTEMPTS',
        message: 'Muitas tentativas. Tente de novo mais tarde.',
        retryAfterSeconds: 120,
      },
    });
    const v = makeApi(() =>
      problem(422, { code: 'VALIDATION_ERROR', errors: { email: 'Informe um e-mail válido.' } }),
    );
    expect(await v.api.request(post)).toMatchObject({
      error: { fieldErrors: { email: 'Informe um e-mail válido.' } },
    });
  });

  it('erro sem problem+json cai no mapa por status; não vaza o corpo', async () => {
    const { api } = makeApi(
      () => new Response('<html>stack trace at /srv/api/x.ts</html>', { status: 500 }),
    );
    const res = await api.request(post);
    expect(res).toMatchObject({ ok: false, error: { code: 'INTERNAL_ERROR' } });
    expect(JSON.stringify(res)).not.toContain('stack');
  });

  it('resposta 2xx fora do contrato vira INVALID_RESPONSE', async () => {
    const { api } = makeApi(() => json({ outra: 'coisa' }));
    expect(await api.request(get)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_RESPONSE' },
    });
    const html = makeApi(() => new Response('<html>', { status: 200 }));
    expect(await html.api.request(get)).toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
  });

  it('204 sem schema retorna sucesso vazio', async () => {
    const { api } = makeApi(() => new Response(null, { status: 204 }));
    expect(await api.request({ method: 'POST', path: '/v1/auth/logout', schema: null })).toEqual({
      ok: true,
      data: undefined,
    });
  });

  it('reporta conectividade: resposta HTTP = reachable; rede/503 = unreachable', async () => {
    const events: string[] = [];
    const a = makeApi(() => problem(401, { code: 'UNAUTHENTICATED' }), {
      onConnectivity: (e) => events.push(e),
    });
    await a.api.request(get);
    const b = makeApi(
      () => {
        throw new TypeError('x');
      },
      { onConnectivity: (e) => events.push(e) },
    );
    await b.api.request(post);
    const c = makeApi(() => problem(503, {}), { onConnectivity: (e) => events.push(e) });
    await c.api.request(post);
    expect(events).toEqual(['reachable', 'unreachable', 'unreachable']);
  });

  it('não ignora erro de TLS: falha de certificado é erro de rede, sem "continuar mesmo assim"', async () => {
    const spy = vi.fn();
    const { api } = makeApi(() => {
      spy();
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'CERT_HAS_EXPIRED' } });
    });
    const res = await api.request(post);
    expect(res).toMatchObject({ ok: false, error: { code: 'NETWORK_ERROR' } });
    expect(JSON.stringify(res)).not.toContain('CERT');
  });
});
