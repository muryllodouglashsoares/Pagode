import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import type {
  ConnectionState,
  PagodeApi,
  PublicUser,
  Result,
  UserSession,
} from '@pagode/contracts';
import { App } from './App';
import { AuthProvider } from './auth/AuthProvider';

export const USER: PublicUser = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'ana@example.com',
  displayName: 'Ana Souza',
  createdAt: '2026-12-18T12:00:00.000Z',
};

export const okR = <T,>(data: T): Result<T> => ({ ok: true, data });
export const errR = (
  code: Parameters<typeof Object>[0] extends never ? never : string,
  message: string,
  extra: Record<string, unknown> = {},
): Result<never> => ({ ok: false, error: { code, message, ...extra } }) as unknown as Result<never>;

export function installPagode(
  overrides: Partial<{
    getSession: () => Promise<Result<UserSession | null>>;
    login: PagodeApi['auth']['login'];
    register: PagodeApi['auth']['register'];
    logout: () => Promise<Result<void>>;
    secure: boolean;
    connection: ConnectionState;
    monitors: Partial<PagodeApi['monitors']>;
  }> = {},
) {
  let listener: ((s: ConnectionState) => void) | null = null;
  const missing = async () => errR('NOT_FOUND', 'Não encontramos o que você procurava.');
  const m = overrides.monitors ?? {};
  const api = {
    monitors: {
      list: vi.fn(m.list ?? (async () => okR({ items: [], total: 0, limit: 20 }))),
      get: vi.fn(m.get ?? missing),
      create: vi.fn(m.create ?? missing),
      update: vi.fn(m.update ?? missing),
      delete: vi.fn(m.delete ?? (async () => okR(undefined))),
      pause: vi.fn(m.pause ?? missing),
      resume: vi.fn(m.resume ?? missing),
    },
    auth: {
      getSession: vi.fn(overrides.getSession ?? (async () => okR(null))),
      login: vi.fn(overrides.login ?? (async () => okR({ user: USER }))),
      register: vi.fn(overrides.register ?? (async () => okR({ user: USER }))),
      logout: vi.fn(overrides.logout ?? (async () => okR(undefined))),
    },
    app: {
      getInfo: vi.fn(async () =>
        okR({
          version: '0.1.0',
          platform: 'linux' as const,
          secureStorageAvailable: overrides.secure ?? true,
        }),
      ),
    },
    connection: {
      getState: vi.fn(async () => okR(overrides.connection ?? ('online' as ConnectionState))),
      onChange: vi.fn((cb: (s: ConnectionState) => void) => {
        listener = cb;
        return () => {
          listener = null;
        };
      }),
    },
  };
  (window as unknown as { pagode: unknown }).pagode = api;
  return { api, emitConnection: (s: ConnectionState) => listener?.(s) };
}

export function renderApp(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}
