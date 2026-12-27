import { describe, expect, it } from 'vitest';
import { IPC_CHANNELS } from '@pagode/contracts';
import { createIpcRegistrar } from '../src/main/ipc';
import type { IpcEventLike } from '../src/main/ipc';
import { registerMonitorIpc } from '../src/main/monitors';
import { trustedOrigins } from '../src/main/security';
import { SessionManager } from '../src/main/session-manager';
import { MemoryStore, RT, json, makeApi, problem } from './helpers';

const ID = '33333333-3333-4333-8333-333333333333';
const event: IpcEventLike = { senderFrame: { url: 'app://pagode/index.html', parent: null } };

function setup(monitorResponse: () => Response) {
  const { api, calls } = makeApi((url) =>
    url.endsWith('/v1/auth/refresh')
      ? json({ accessToken: 'a', refreshToken: RT(2), accessTokenExpiresIn: 900 })
      : url.endsWith('/v1/me')
        ? problem(503, { code: 'SERVICE_UNAVAILABLE' })
        : monitorResponse(),
  );
  const store = new MemoryStore();
  store.token = RT(1);
  const sessions = new SessionManager(api, store, { warn: () => {} });
  const handlers = new Map<string, (e: IpcEventLike, ...a: unknown[]) => unknown>();
  const ipc = createIpcRegistrar({
    ipcMain: { handle: (c, l) => void handlers.set(c, l) },
    origins: () => trustedOrigins(undefined),
    log: { warn: () => {}, error: () => {} },
  });
  registerMonitorIpc(ipc, sessions);
  const invoke = async (channel: string, ...args: unknown[]) => {
    await sessions.getSession(); // carrega o token guardado
    return handlers.get(channel)?.(event, ...args);
  };
  return { invoke, calls };
}

describe('IPC de monitores', () => {
  it('recusa id que não é UUID (nada é montado no caminho) e campo de dono', async () => {
    const { invoke, calls } = setup(() => json({}));
    for (const result of [
      await invoke(IPC_CHANNELS.monitorsDelete, '../auth/logout'),
      await invoke(IPC_CHANNELS.monitorsUpdate, ID, { name: 'x', userId: ID }),
    ]) {
      expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    }
    expect(calls.some((c) => c.url.includes('monitors'))).toBe(false);
  });

  it('exclui com DELETE autenticado, sem corpo e sem retentativa', async () => {
    const { invoke, calls } = setup(() => new Response(null, { status: 204 }));
    expect(await invoke(IPC_CHANNELS.monitorsDelete, ID)).toEqual({ ok: true, data: undefined });
    const sent = calls.filter((c) => c.url.endsWith(`/v1/monitors/${ID}`));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.init.method).toBe('DELETE');
    expect(sent[0]?.init.body).toBeUndefined();
  });

  it('traduz o erro de cota da API', async () => {
    const { invoke } = setup(() => problem(409, { code: 'MONITOR_LIMIT_REACHED' }));
    const result = await invoke(IPC_CHANNELS.monitorsCreate, {
      name: 'x',
      url: 'https://example.com',
      authorizationConfirmed: true,
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'MONITOR_LIMIT_REACHED' } });
  });
});
