import { createServer } from 'node:http';
import type { RequestListener, Server } from 'node:http';
import type { AddressInfo, Server as NetServer } from 'node:net';
import type { Dial } from '../src/check/http-request';
import type { CheckTarget } from '../src/check/execute-check';

/** Endereço público fictício: passa pela política; o `dial` o leva ao simulador local. */
export const PUBLIC_IP = '93.184.216.34';
export const publicDns = async () => [PUBLIC_IP];

const open: NetServer[] = [];

export async function listen(server: NetServer): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  open.push(server);
  return (server.address() as AddressInfo).port;
}

export async function serve(handler: RequestListener): Promise<number> {
  return listen(createServer(handler));
}

export async function closeServers(): Promise<void> {
  for (const server of open.splice(0)) {
    (server as Server).closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

/** Desvia a conexão DEPOIS da validação; a política de destino continua inteira. */
export const toLocal =
  (port: number): Dial =>
  () => ({ address: '127.0.0.1', port });

/** Uma porta sem ninguém escutando. */
export async function closedPort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  open.splice(open.indexOf(server), 1);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export const target = (overrides: Partial<CheckTarget> = {}): CheckTarget => ({
  url: 'http://api.example.com/health',
  timeoutMs: 5000,
  expectedStatusMin: 200,
  expectedStatusMax: 299,
  followRedirects: true,
  ...overrides,
});
