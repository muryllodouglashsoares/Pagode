import { IPC_CHANNELS, connectionStateSchema } from '@pagode/contracts';
import type { ConnectionState, PagodeApi, Result, UserSession, AppInfo } from '@pagode/contracts';

/** O que o preload precisa do Electron. Nada além disto é tocado. */
export interface IpcBridge {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  on(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
  removeListener(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
}

/**
 * Monta `window.pagode`: um método nomeado por operação, cada um ligado a um canal FIXO.
 * Não há função que aceite nome de canal, nem acesso a ipcRenderer (security.md §3).
 */
export function createPagodeApi(bridge: IpcBridge): PagodeApi {
  const call = <T>(channel: string, ...args: unknown[]) =>
    bridge.invoke(channel, ...args) as Promise<Result<T>>;

  return {
    auth: {
      register: (input) => call<UserSession>(IPC_CHANNELS.authRegister, input),
      login: (input) => call<UserSession>(IPC_CHANNELS.authLogin, input),
      logout: () => call<void>(IPC_CHANNELS.authLogout),
      getSession: () => call<UserSession | null>(IPC_CHANNELS.authGetSession),
    },
    app: {
      getInfo: () => call<AppInfo>(IPC_CHANNELS.appGetInfo),
    },
    connection: {
      getState: () => call<ConnectionState>(IPC_CHANNELS.connectionGetState),
      onChange(callback) {
        const listener = (_event: unknown, value: unknown) => {
          const parsed = connectionStateSchema.safeParse(value);
          if (parsed.success) callback(parsed.data); // só o enum; o `event` nunca sai do preload
        };
        bridge.on(IPC_CHANNELS.connectionChanged, listener);
        return () => bridge.removeListener(IPC_CHANNELS.connectionChanged, listener);
      },
    },
  };
}
