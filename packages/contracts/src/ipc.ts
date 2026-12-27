import { z } from 'zod';
import { loginInputSchema, registerInputSchema } from './auth';
import type { LoginInput, RegisterInput, UserSession } from './auth';
import type { Result } from './result';
import { createMonitorSchema, monitorIdSchema, updateMonitorSchema } from './monitor';
import type { CreateMonitorInput, Monitor, MonitorList, UpdateMonitorInput } from './monitor';

/**
 * Único lugar onde nomes de canal existem. O preload só usa estas constantes
 * (nunca monta canal a partir de entrada) — security.md §3.
 */
export const IPC_CHANNELS = {
  authRegister: 'auth:register',
  authLogin: 'auth:login',
  authLogout: 'auth:logout',
  authGetSession: 'auth:get-session',
  appGetInfo: 'app:get-info',
  monitorsList: 'monitors:list',
  monitorsGet: 'monitors:get',
  monitorsCreate: 'monitors:create',
  monitorsUpdate: 'monitors:update',
  monitorsDelete: 'monitors:delete',
  monitorsPause: 'monitors:pause',
  monitorsResume: 'monitors:resume',
  connectionGetState: 'connection:get-state',
  /** Evento main → renderer. Único evento permitido. */
  connectionChanged: 'connection:changed',
} as const;

export type IpcInvokeChannel = Exclude<
  (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS],
  typeof IPC_CHANNELS.connectionChanged
>;

/** Schema dos argumentos de cada canal `invoke`; tupla vazia = sem argumentos. */
export const IPC_ARGS_SCHEMAS = {
  [IPC_CHANNELS.authRegister]: z.tuple([registerInputSchema]),
  [IPC_CHANNELS.authLogin]: z.tuple([loginInputSchema]),
  [IPC_CHANNELS.authLogout]: z.tuple([]),
  [IPC_CHANNELS.authGetSession]: z.tuple([]),
  [IPC_CHANNELS.appGetInfo]: z.tuple([]),
  [IPC_CHANNELS.monitorsList]: z.tuple([]),
  [IPC_CHANNELS.monitorsGet]: z.tuple([monitorIdSchema]),
  [IPC_CHANNELS.monitorsCreate]: z.tuple([createMonitorSchema]),
  [IPC_CHANNELS.monitorsUpdate]: z.tuple([monitorIdSchema, updateMonitorSchema]),
  [IPC_CHANNELS.monitorsDelete]: z.tuple([monitorIdSchema]),
  [IPC_CHANNELS.monitorsPause]: z.tuple([monitorIdSchema]),
  [IPC_CHANNELS.monitorsResume]: z.tuple([monitorIdSchema]),
  [IPC_CHANNELS.connectionGetState]: z.tuple([]),
} as const satisfies Record<IpcInvokeChannel, z.ZodType>;

export const CONNECTION_STATES = ['online', 'reconnecting', 'offline'] as const;
export type ConnectionState = (typeof CONNECTION_STATES)[number];
export const connectionStateSchema = z.enum(CONNECTION_STATES);

export interface AppInfo {
  version: string;
  platform: 'win32' | 'darwin' | 'linux' | 'other';
  /**
   * Falso quando o sistema não oferece cofre seguro (security.md §5.3): a sessão não é
   * guardada em disco e o usuário entra de novo a cada abertura.
   */
  secureStorageAvailable: boolean;
}

/** Superfície completa de `window.pagode` (architecture.md §3.4). */
export interface PagodeApi {
  auth: {
    register(input: RegisterInput): Promise<Result<UserSession>>;
    login(input: LoginInput): Promise<Result<UserSession>>;
    logout(): Promise<Result<void>>;
    getSession(): Promise<Result<UserSession | null>>;
  };
  app: {
    getInfo(): Promise<Result<AppInfo>>;
  };
  monitors: {
    list(): Promise<Result<MonitorList>>;
    get(id: string): Promise<Result<Monitor>>;
    create(input: CreateMonitorInput): Promise<Result<Monitor>>;
    update(id: string, input: UpdateMonitorInput): Promise<Result<Monitor>>;
    delete(id: string): Promise<Result<void>>;
    pause(id: string): Promise<Result<Monitor>>;
    resume(id: string): Promise<Result<Monitor>>;
  };
  connection: {
    getState(): Promise<Result<ConnectionState>>;
    /** Retorna a função que cancela a assinatura. */
    onChange(callback: (state: ConnectionState) => void): () => void;
  };
}

/** Chaves exatas esperadas em `window.pagode` (usadas por testes de superfície). */
export const PAGODE_API_SHAPE = {
  auth: ['register', 'login', 'logout', 'getSession'],
  app: ['getInfo'],
  monitors: ['list', 'get', 'create', 'update', 'delete', 'pause', 'resume'],
  connection: ['getState', 'onChange'],
} as const;

export const IPC_ORIGIN = 'app://pagode';
