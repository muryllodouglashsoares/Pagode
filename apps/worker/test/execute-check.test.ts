import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingHttpHeaders } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { classifyError, DEGRADED_AFTER_MS, successOutcome } from '../src/check/classify';
import { executeCheck } from '../src/check/execute-check';
import {
  closedPort,
  closeServers,
  listen,
  publicDns,
  PUBLIC_IP,
  serve,
  target,
  toLocal,
} from './helpers';

afterEach(closeServers);

const run = (port: number, overrides = {}, deps = {}) =>
  executeCheck(target(overrides), { resolveHost: publicDns, dial: toLocal(port), ...deps });

describe('execução HTTP', () => {
  it('faz um GET identificado, sem credenciais, e mede a latência', async () => {
    let seen: { method?: string; url?: string; headers: IncomingHttpHeaders } | undefined;
    const port = await serve((req, res) => {
      seen = { method: req.method, url: req.url, headers: req.headers };
      setTimeout(() => res.end('ok'), 60);
    });
    const result = await run(port, { url: 'http://api.example.com/health?v=1' });

    expect(result).toMatchObject({
      outcome: 'UP',
      failureKind: null,
      httpStatus: 200,
      redirectCount: 0,
      remoteIp: PUBLIC_IP,
      errorDetail: null,
    });
    expect(result.latencyMs).toBeGreaterThanOrEqual(50);
    expect(Number.isInteger(result.latencyMs)).toBe(true);
    expect(seen?.method).toBe('GET');
    expect(seen?.url).toBe('/health?v=1');
    expect(seen?.headers.host).toBe('api.example.com');
    expect(seen?.headers['user-agent']).toMatch(/^Pagode-Monitor\/\d+\.\d+\.\d+$/);
    expect(seen?.headers.authorization).toBeUndefined();
    expect(seen?.headers.cookie).toBeUndefined();
  });

  it('status fora da faixa esperada não é sucesso; a faixa do monitor é respeitada', async () => {
    const port = await serve((_req, res) => res.writeHead(503).end());
    expect(await run(port)).toMatchObject({
      outcome: 'DOWN',
      failureKind: 'UNEXPECTED_STATUS',
      httpStatus: 503,
    });
    expect(await run(port, { expectedStatusMin: 503, expectedStatusMax: 503 })).toMatchObject({
      outcome: 'UP',
    });
  });

  it('lento demais é DEGRADED', () => {
    expect(successOutcome(DEGRADED_AFTER_MS)).toBe('UP');
    expect(successOutcome(DEGRADED_AFTER_MS + 1)).toBe('DEGRADED');
  });

  it('timeout encerra a conexão e classifica', async () => {
    let closed: () => void;
    const connectionClosed = new Promise<void>((resolve) => (closed = resolve));
    const port = await serve((req) => req.socket.on('close', () => closed()));
    const started = performance.now();
    const result = await run(port, { timeoutMs: 1000 });

    expect(result).toMatchObject({
      outcome: 'DOWN',
      failureKind: 'TIMEOUT',
      httpStatus: null,
      latencyMs: null,
    });
    expect(performance.now() - started).toBeLessThan(2500);
    await connectionClosed;
  });

  it('o limite é um só para a cadeia de redirecionamentos', async () => {
    const port = await serve((req, res) => {
      setTimeout(() => {
        if (req.url === '/health') res.writeHead(302, { location: '/two' }).end();
        else res.end();
      }, 700);
    });
    expect(await run(port, { timeoutMs: 1000 })).toMatchObject({ failureKind: 'TIMEOUT' });
  });

  it('o limite total inclui o DNS', async () => {
    const result = await executeCheck(target({ timeoutMs: 1000 }), {
      resolveHost: () => new Promise<string[]>(() => {}),
    });
    expect(result).toMatchObject({ failureKind: 'TIMEOUT', remoteIp: null });
  });

  it('falha de DNS', async () => {
    const result = await executeCheck(target(), {
      resolveHost: async () => {
        throw new Error('ENOTFOUND');
      },
    });
    expect(result).toMatchObject({ outcome: 'DOWN', failureKind: 'DNS_FAILURE', remoteIp: null });
  });

  it('conexão recusada', async () => {
    expect(await run(await closedPort())).toMatchObject({
      outcome: 'DOWN',
      failureKind: 'CONNECTION_REFUSED',
      httpStatus: null,
      remoteIp: null,
    });
  });

  it('conexão interrompida antes da resposta', async () => {
    const port = await serve((req) => req.socket.destroy());
    expect(await run(port)).toMatchObject({ failureKind: 'CONNECTION_RESET', httpStatus: null });
  });

  it('tenta o próximo endereço validado quando o primeiro recusa', async () => {
    const port = await serve((_req, res) => res.end());
    const second = '93.184.216.35';
    const result = await executeCheck(target(), {
      resolveHost: async () => [PUBLIC_IP, second],
      dial: (address) => ({ address: address === second ? '127.0.0.1' : '127.0.0.2', port }),
    });
    expect(result).toMatchObject({ outcome: 'UP', remoteIp: second });
  });

  it('não lê o corpo: responde nos cabeçalhos e derruba a conexão', async () => {
    let closed: () => void;
    const connectionClosed = new Promise<void>((resolve) => (closed = resolve));
    const chunk = Buffer.alloc(64 * 1024);
    const port = await serve((_req, res) => {
      res.writeHead(200);
      const pump = () => {
        if (!res.destroyed) res.write(chunk, () => setImmediate(pump));
      };
      res.on('close', () => closed());
      pump();
    });
    expect(await run(port)).toMatchObject({ outcome: 'UP' });
    await connectionClosed;
  });

  it('limita o tamanho dos cabeçalhos', async () => {
    const port = await serve((_req, res) =>
      res.writeHead(200, { 'x-big': 'a'.repeat(20_000) }).end(),
    );
    const result = await run(port);
    expect(result).toMatchObject({ outcome: 'DOWN', failureKind: 'CONNECTION_RESET' });
    expect(result.errorDetail).toContain('HPE_HEADER_OVERFLOW');
  });

  it('status fora de 100–599 não vai para a coluna numérica', async () => {
    const port = await listen(
      createTcpServer((socket) => {
        socket.once('data', () => socket.end('HTTP/1.1 999 Estranho\r\nContent-Length: 0\r\n\r\n'));
      }),
    );
    expect(await run(port)).toMatchObject({
      failureKind: 'UNEXPECTED_STATUS',
      httpStatus: null,
    });
  });

  it('erro não reconhecido é falha interna, não queda do alvo', async () => {
    const result = await executeCheck(target(), {
      resolveHost: publicDns,
      dial: () => {
        throw new Error('defeito interno com 10.0.0.1');
      },
    });
    expect(result).toMatchObject({ outcome: 'UNKNOWN', failureKind: 'INTERNAL_ERROR' });
    expect(result.errorDetail).not.toContain('10.0.0.1');
    const noRoute = Object.assign(new Error('x'), { code: 'ENETUNREACH' });
    expect(classifyError(noRoute).failureKind).toBe('INTERNAL_ERROR');
  });

  it('encerramento do worker não produz resultado sobre o alvo', async () => {
    const port = await serve(() => {});
    const shutdown = new AbortController();
    setTimeout(() => shutdown.abort(), 100);
    await expect(
      executeCheck(target(), { resolveHost: publicDns, dial: toLocal(port) }, shutdown.signal),
    ).rejects.toBeDefined();
  });
});

describe('redirecionamentos', () => {
  /** `/r/N` redireciona até `/r/0`, que responde 200. */
  const chain = () =>
    serve((req, res) => {
      const left = Number(req.url?.split('/')[2]);
      if (left > 0) res.writeHead(302, { location: `/r/${left - 1}` }).end();
      else res.end();
    });
  const at = (n: number) => ({ url: `http://api.example.com/r/${n}` });

  it('segue até 5 saltos', async () => {
    expect(await run(await chain(), at(5))).toMatchObject({ outcome: 'UP', redirectCount: 5 });
  });

  it('o sexto salto é recusado', async () => {
    expect(await run(await chain(), at(6))).toMatchObject({
      outcome: 'DOWN',
      failureKind: 'TOO_MANY_REDIRECTS',
      httpStatus: 302,
      redirectCount: 5,
    });
  });

  it('desabilitados: o 3xx é a resposta', async () => {
    const port = await chain();
    expect(await run(port, { ...at(1), followRedirects: false })).toMatchObject({
      failureKind: 'UNEXPECTED_STATUS',
      httpStatus: 302,
      redirectCount: 0,
    });
    expect(
      await run(port, { ...at(1), followRedirects: false, expectedStatusMax: 399 }),
    ).toMatchObject({ outcome: 'UP' });
  });

  it('para outro domínio: resolve de novo e não repassa cookies', async () => {
    const hosts: string[] = [];
    const headers: IncomingHttpHeaders[] = [];
    const port = await serve((req, res) => {
      headers.push(req.headers);
      if (headers.length === 1) {
        res
          .writeHead(307, { location: 'http://other.example.org/x', 'set-cookie': 's=segredo' })
          .end();
      } else res.end();
    });
    const result = await run(
      port,
      {},
      {
        resolveHost: async (host: string) => {
          hosts.push(host);
          return [PUBLIC_IP];
        },
      },
    );
    expect(result).toMatchObject({ outcome: 'UP', redirectCount: 1 });
    expect(hosts).toEqual(['api.example.com', 'other.example.org']);
    expect(headers[1]?.host).toBe('other.example.org');
    expect(headers[1]?.cookie).toBeUndefined();
    expect(headers[1]?.referer).toBeUndefined();
  });
});

describe('TLS', () => {
  let dir: string;
  let ca: string;
  let port: number;
  const names: (string | false | null)[] = [];

  beforeAll(() => {
    // Certificados descartáveis, gerados a cada execução (nenhuma chave no repositório).
    dir = mkdtempSync(join(tmpdir(), 'pagode-tls-'));
    const file = (name: string) => join(dir, name);
    const openssl = (...args: string[]) => execFileSync('openssl', args, { stdio: 'pipe' });
    const key = ['-newkey', 'rsa:2048', '-nodes'];
    openssl(
      'req',
      '-x509',
      ...key,
      '-keyout',
      file('ca.key'),
      '-out',
      file('ca.pem'),
      '-days',
      '2',
      '-subj',
      '/CN=Pagode Test CA',
      '-addext',
      'basicConstraints=critical,CA:TRUE',
      '-addext',
      'keyUsage=critical,keyCertSign',
    );
    openssl(
      'req',
      ...key,
      '-keyout',
      file('leaf.key'),
      '-out',
      file('leaf.csr'),
      '-subj',
      '/CN=leaf',
    );
    writeFileSync(file('ext'), 'subjectAltName=DNS:tls.example.com\n');
    openssl(
      'x509',
      '-req',
      '-in',
      file('leaf.csr'),
      '-CA',
      file('ca.pem'),
      '-CAkey',
      file('ca.key'),
      '-CAcreateserial',
      '-out',
      file('leaf.pem'),
      '-days',
      '2',
      '-extfile',
      file('ext'),
    );
    ca = readFileSync(file('ca.pem'), 'utf8');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const start = async () => {
    const server = createHttpsServer(
      { key: readFileSync(join(dir, 'leaf.key')), cert: readFileSync(join(dir, 'leaf.pem')) },
      (req, res) => {
        names.push((req.socket as unknown as { servername: string }).servername);
        res.end();
      },
    );
    port = await listen(server);
  };

  it('valida o certificado contra o nome original, não contra o IP', async () => {
    await start();
    const result = await run(port, { url: 'https://tls.example.com/' }, { ca });
    expect(result).toMatchObject({ outcome: 'UP', remoteIp: PUBLIC_IP });
    expect(names.at(-1)).toBe('tls.example.com');
  });

  it('autoridade desconhecida', async () => {
    await start();
    expect(await run(port, { url: 'https://tls.example.com/' })).toMatchObject({
      outcome: 'DOWN',
      failureKind: 'TLS_ERROR',
    });
  });

  it('nome que não está no certificado', async () => {
    await start();
    expect(await run(port, { url: 'https://outro.example.com/' }, { ca })).toMatchObject({
      failureKind: 'TLS_ERROR',
    });
  });

  it('servidor que não fala TLS', async () => {
    const plain = await serve((_req, res) => res.end());
    expect(await run(plain, { url: 'https://tls.example.com/' })).toMatchObject({
      failureKind: 'TLS_ERROR',
    });
  });
});
