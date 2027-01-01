import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeCheck } from '../src/check/execute-check';
import { closeServers, publicDns, PUBLIC_IP, serve, target, toLocal } from './helpers';

afterEach(closeServers);

const BLOCKED = { outcome: 'DOWN', failureKind: 'TARGET_NOT_ALLOWED' };

/** Simulador que conta requisições: um destino bloqueado não pode gerar nenhuma. */
async function simulator(location?: string) {
  const state = { hits: 0, port: 0 };
  state.port = await serve((_req, res) => {
    state.hits += 1;
    if (location) res.writeHead(302, { location }).end();
    else res.end();
  });
  return state;
}

describe('SSRF na execução (security.md §8)', () => {
  it.each([
    'http://localhost/',
    'http://127.0.0.1/',
    'http://2130706433/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://0.0.0.0/',
    'http://10.0.0.5/',
    'http://172.16.0.1/',
    'http://192.168.1.1/',
    'http://100.64.0.1/',
    'http://[fd00::1]/',
    'http://[fe80::1]/',
    'http://192.0.2.1/',
    'http://240.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/',
    'http://168.63.129.16/',
    'http://100.100.100.200/',
  ])('não abre conexão para %s, mesmo gravado no banco', async (url) => {
    const dial = vi.fn(toLocal(1));
    const result = await executeCheck(target({ url }), { resolveHost: publicDns, dial });
    expect(result).toMatchObject({ ...BLOCKED, remoteIp: null });
    expect(dial).not.toHaveBeenCalled();
  });

  it('um único endereço privado entre os resolvidos reprova o nome', async () => {
    const dial = vi.fn(toLocal(1));
    const result = await executeCheck(target(), {
      resolveHost: async () => [PUBLIC_IP, '10.0.0.1'],
      dial,
    });
    expect(result).toMatchObject(BLOCKED);
    expect(dial).not.toHaveBeenCalled();
  });

  it('conecta só ao endereço validado, sem resolver o nome de novo (rebinding)', async () => {
    const server = await simulator();
    // Primeira resposta pública, as seguintes apontam para loopback.
    const resolveHost = vi.fn(async () =>
      resolveHost.mock.calls.length === 1 ? [PUBLIC_IP] : ['127.0.0.1'],
    );
    const dialed: string[] = [];
    const deps = {
      resolveHost,
      dial: (address: string) => {
        dialed.push(address);
        return { address: '127.0.0.1', port: server.port };
      },
    };
    // `.invalid` nunca resolve no DNS real: se o cliente HTTP consultasse por conta própria, falharia.
    const url = 'http://rebind.pagode.invalid/';

    expect(await executeCheck(target({ url }), deps)).toMatchObject({ outcome: 'UP' });
    expect(resolveHost).toHaveBeenCalledTimes(1);
    expect(dialed).toEqual([PUBLIC_IP]);
    expect(await executeCheck(target({ url }), deps)).toMatchObject(BLOCKED);
    expect(server.hits).toBe(1);
  });

  it('DNS que muda entre os saltos de um redirecionamento é barrado', async () => {
    const server = await simulator('/next');
    let calls = 0;
    const result = await executeCheck(target(), {
      resolveHost: async () => (calls++ === 0 ? [PUBLIC_IP] : ['169.254.169.254']),
      dial: toLocal(server.port),
    });
    expect(result).toMatchObject({ ...BLOCKED, httpStatus: 302, redirectCount: 1 });
    expect(server.hits).toBe(1);
  });

  it.each([
    'http://127.0.0.1/',
    'http://10.0.0.1/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://localhost/',
    'http://privado.example.com/',
    'http://api.example.com:6379/',
    'http://user:pass@api.example.com/',
    'file:///etc/passwd',
    'gopher://api.example.com/',
    'http://[malformado',
  ])('redirecionamento para %s não é seguido', async (location) => {
    const server = await simulator(location);
    const result = await executeCheck(target(), {
      resolveHost: async (host) => (host === 'privado.example.com' ? ['10.1.1.1'] : [PUBLIC_IP]),
      dial: toLocal(server.port),
    });
    expect(result).toMatchObject({ ...BLOCKED, httpStatus: 302 });
    expect(server.hits).toBe(1);
  });
});
