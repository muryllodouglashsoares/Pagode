import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config/env';
import { isOlderVersion } from '../src/plugins/client-version';
import { isDatabaseUnavailable } from '../src/plugins/errors';
import { strictSslMode } from '../src/shared/db/client';
import { buildApp } from '../src/app';
import { createTestApp, prisma, testConfig } from './helpers/app';

const NEON = 'postgresql://u:p@ep-x-pooler.us-east-1.aws.neon.tech/neondb';
const production = (overrides: Record<string, string> = {}) => ({
  NODE_ENV: 'production',
  DATABASE_URL: `${NEON}?sslmode=require&channel_binding=require`,
  JWT_SECRET: 'k3J9'.repeat(11),
  TRUST_PROXY: '3',
  ...overrides,
});

describe('configuração de produção', () => {
  it('aceita Neon com TLS e um número de proxies', () => {
    expect(loadConfig(production()).trustProxy).toBe(3);
  });

  it('recusa banco remoto sem TLS e TRUST_PROXY=true, sem vazar valores', () => {
    const cases: Record<string, string>[] = [{ DATABASE_URL: NEON }, { TRUST_PROXY: 'true' }];
    for (const bad of cases) {
      expect(() => loadConfig(production(bad))).toThrow(ConfigError);
      expect(() => loadConfig(production(bad))).not.toThrow(/neon\.tech/);
    }
  });

  it('fixa a verificação do certificado sem alterar o resto da URL', () => {
    expect(strictSslMode(`${NEON}?sslmode=require&channel_binding=require`)).toBe(
      `${NEON}?sslmode=verify-full&channel_binding=require`,
    );
    expect(strictSslMode(NEON)).toBe(NEON);
  });
});

describe('versão mínima do desktop', () => {
  it('compara versões numericamente', () => {
    expect(isOlderVersion('0.9.0', '0.10.0')).toBe(true);
    expect(isOlderVersion('1.0.0', '0.10.0')).toBe(false);
    expect(isOlderVersion('0.2.0', '0.2.0')).toBe(false);
    expect(isOlderVersion('lixo', '0.2.0')).toBe(true);
  });

  it('responde 426 a versões antigas, sem afetar os health checks', async () => {
    const app = await createTestApp({ env: { MIN_CLIENT_VERSION: '0.2.0' } });
    const call = (url: string, version: string) =>
      app.inject({ method: 'GET', url, headers: { 'x-pagode-client': version } });

    const old = await call('/v1/me', '0.1.0');
    expect(old.statusCode).toBe(426);
    expect(old.json()).toMatchObject({ code: 'UPGRADE_REQUIRED' });
    expect((await call('/v1/me', '0.2.0')).statusCode).toBe(401);
    expect((await call('/health', '0.1.0')).statusCode).toBe(200);
    await app.close();
  });

  it('TRUST_PROXY numérico ignora o IP forjado pelo cliente', async () => {
    const app = await buildApp({ config: testConfig({ TRUST_PROXY: '3' }), prisma: prisma() });
    app.get('/_ip', async (request) => ({ ip: request.ip }));
    const res = await app.inject({
      method: 'GET',
      url: '/_ip',
      // forjado, cliente real, borda da Cloudflare, rede interna do Render
      headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.9, 162.158.0.1, 10.0.0.1' },
    });
    expect(res.json()).toEqual({ ip: '203.0.113.9' });

    // Conexão direta de um endereço público: o cabeçalho é ignorado.
    const direct = await app.inject({
      method: 'GET',
      url: '/_ip',
      remoteAddress: '198.51.100.7',
      headers: { 'x-forwarded-for': '1.2.3.4' },
    });
    expect(direct.json()).toEqual({ ip: '198.51.100.7' });
    await app.close();
  });
});

describe('banco indisponível vira 503', () => {
  it('reconhece as falhas do pooler e do driver, sem confundir com erros da aplicação', () => {
    const viaAdapter = {
      code: 'P2010',
      meta: { driverAdapterError: { cause: { originalCode: '08P01' } } },
    };
    expect(isDatabaseUnavailable(viaAdapter)).toBe(true);
    expect(isDatabaseUnavailable(new Error('timeout exceeded when trying to connect'))).toBe(true);
    expect(isDatabaseUnavailable({ code: 'P2002' })).toBe(false);
  });
});
