import {
  IPC_CHANNELS,
  monitorListResponseSchema,
  monitorResponseSchema,
  ok,
} from '@pagode/contracts';
import type { Monitor, Result } from '@pagode/contracts';
import type { ApiRequest } from './api-client';
import type { IpcRegistrar } from './ipc';
import type { SessionManager } from './session-manager';

const BASE = '/v1/monitors';

/** Canais de monitores: cada um vira uma única chamada autenticada à API. */
export function registerMonitorIpc(ipc: IpcRegistrar, sessions: SessionManager): void {
  const one = async (
    req: Pick<ApiRequest<unknown>, 'method' | 'path' | 'body'>,
  ): Promise<Result<Monitor>> => {
    const res = await sessions.request({ ...req, schema: monitorResponseSchema });
    return res.ok ? ok(res.data.monitor) : res;
  };

  ipc.handle(IPC_CHANNELS.monitorsList, () =>
    sessions.request({ method: 'GET', path: BASE, schema: monitorListResponseSchema }),
  );
  ipc.handle(IPC_CHANNELS.monitorsGet, (id) => one({ method: 'GET', path: `${BASE}/${id}` }));
  ipc.handle(IPC_CHANNELS.monitorsCreate, (body) => one({ method: 'POST', path: BASE, body }));
  ipc.handle(IPC_CHANNELS.monitorsUpdate, (id, body) =>
    one({ method: 'PATCH', path: `${BASE}/${id}`, body }),
  );
  ipc.handle(IPC_CHANNELS.monitorsDelete, (id) =>
    sessions.request({ method: 'DELETE', path: `${BASE}/${id}`, schema: null }),
  );
  ipc.handle(IPC_CHANNELS.monitorsPause, (id) =>
    one({ method: 'POST', path: `${BASE}/${id}/pause` }),
  );
  ipc.handle(IPC_CHANNELS.monitorsResume, (id) =>
    one({ method: 'POST', path: `${BASE}/${id}/resume` }),
  );
}
