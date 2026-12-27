import { describe, expect, it, vi } from 'vitest';
import { IPC_CHANNELS, PAGODE_API_SHAPE } from '@pagode/contracts';
import { createPagodeApi } from '../src/preload/api';
import type { IpcBridge } from '../src/preload/api';

function bridge() {
  const used = new Set<string>();
  const listeners = new Map<string, (e: unknown, ...a: unknown[]) => void>();
  const b: IpcBridge = {
    invoke: vi.fn(async (channel: string) => {
      used.add(channel);
      return { ok: true, data: null };
    }),
    on: (c, l) => {
      used.add(c);
      listeners.set(c, l);
    },
    removeListener: (c) => void listeners.delete(c),
  };
  return { b, used, listeners };
}

describe('superfície de window.pagode', () => {
  it('expõe exatamente os métodos nomeados definidos em contracts', () => {
    const api = createPagodeApi(bridge().b);
    expect(Object.keys(api).sort()).toEqual(Object.keys(PAGODE_API_SHAPE).sort());
    for (const [ns, methods] of Object.entries(PAGODE_API_SHAPE)) {
      expect(Object.keys((api as never)[ns]).sort()).toEqual([...methods].sort());
    }
  });

  it('não expõe ipcRenderer, send/invoke genéricos, require ou process', () => {
    const forbidden = [
      'ipcRenderer',
      'invoke',
      'send',
      'sendSync',
      'on',
      'emit',
      'require',
      'process',
      'electron',
    ];
    const walk = (o: unknown, path: string): string[] => {
      if (!o || typeof o !== 'object') return [];
      return Object.entries(o).flatMap(([k, v]) => [
        ...(forbidden.includes(k) ? [`${path}.${k}`] : []),
        ...walk(v, `${path}.${k}`),
      ]);
    };
    expect(walk(createPagodeApi(bridge().b), 'pagode')).toEqual([]);
  });

  it('cada método usa um canal FIXO conhecido; nenhum recebe nome de canal', async () => {
    const { b, used } = bridge();
    const api = createPagodeApi(b);
    await api.auth.register({ displayName: 'A', email: 'a@b.co', password: '1234567890' });
    await api.auth.login({ email: 'a@b.co', password: 'x' });
    await api.auth.logout();
    await api.auth.getSession();
    await api.app.getInfo();
    await api.connection.getState();
    api.connection.onChange(() => {});
    const id = '33333333-3333-4333-8333-333333333333';
    await api.monitors.list();
    await api.monitors.get(id);
    await api.monitors.create({ name: 'A', url: 'https://a.co', authorizationConfirmed: true });
    await api.monitors.update(id, { name: 'B' });
    await api.monitors.delete(id);
    await api.monitors.pause(id);
    await api.monitors.resume(id);
    expect([...used].sort()).toEqual(Object.values(IPC_CHANNELS).sort());
    for (const fn of [api.auth.login, api.auth.logout, api.app.getInfo])
      expect(fn.length).toBeLessThanOrEqual(1);
  });

  it('um argumento malicioso não vira nome de canal', async () => {
    const { b, used } = bridge();
    const api = createPagodeApi(b);
    await api.auth.login({ email: 'shell:openExternal', password: 'x' } as never);
    expect([...used]).toEqual(['auth:login']);
  });

  it('onChange só repassa valores do enum, nunca o evento; e cancela a assinatura', () => {
    const { b, listeners } = bridge();
    const api = createPagodeApi(b);
    const cb = vi.fn();
    const off = api.connection.onChange(cb);
    const l = listeners.get(IPC_CHANNELS.connectionChanged)!;
    l({ sender: 'segredo' }, 'offline');
    l({}, 'qualquer-coisa');
    l({}, { x: 1 });
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith('offline');
    off();
    expect(listeners.has(IPC_CHANNELS.connectionChanged)).toBe(false);
  });
});
