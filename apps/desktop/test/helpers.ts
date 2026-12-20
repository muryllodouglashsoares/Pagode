import { ApiClient } from '../src/main/api-client';
import type { ConnectivityEvent } from '../src/main/api-client';
import type { FileSystemLike, SafeStorageLike, TokenStore } from '../src/main/token-store';

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

export const problem = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify({ status, ...body }), {
    status,
    headers: { 'content-type': 'application/problem+json' },
  });

export type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

export function fakeFetch(handler: Handler) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  }) as typeof fetch;
  return { fn, calls };
}

export function makeApi(
  handler: Handler,
  extra: { onConnectivity?: (e: ConnectivityEvent) => void } = {},
) {
  const f = fakeFetch(handler);
  const sleeps: number[] = [];
  const api = new ApiClient({
    baseUrl: 'http://api.test',
    fetch: f.fn,
    clientVersion: '0.1.0',
    platform: 'linux',
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    ...extra,
  });
  return { api, calls: f.calls, sleeps };
}

export const USER = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'ana@example.com',
  displayName: 'Ana',
  createdAt: '2026-12-18T12:00:00.000Z',
};
export const RT = (n: number) => String(n).padStart(43, 'r');

export class MemoryStore implements TokenStore {
  token: string | null = null;
  secure = true;
  saves: string[] = [];
  async load() {
    return this.token;
  }
  async save(t: string) {
    if (!this.secure) return false;
    this.token = t;
    this.saves.push(t);
    return true;
  }
  async clear() {
    this.token = null;
  }
  isSecure() {
    return this.secure;
  }
}

export function memoryFs(): FileSystemLike & { files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>();
  return {
    files,
    async readFile(p) {
      const f = files.get(p);
      if (!f) throw new Error('ENOENT');
      return f;
    },
    async writeFile(p, d) {
      files.set(p, d);
    },
    async rename(a, b) {
      const f = files.get(a);
      if (f) files.set(b, f);
      files.delete(a);
    },
    async rm(p) {
      files.delete(p);
    },
  };
}

export const xorSafeStorage = (
  opts: { available?: boolean; backend?: string } = {},
): SafeStorageLike => ({
  isEncryptionAvailable: () => opts.available ?? true,
  encryptString: (s) => Buffer.from(Buffer.from(s).map((b) => b ^ 0x5a)),
  decryptString: (b) => Buffer.from(Buffer.from(b).map((x) => x ^ 0x5a)).toString(),
  ...(opts.backend ? { getSelectedStorageBackend: () => opts.backend as string } : {}),
});
