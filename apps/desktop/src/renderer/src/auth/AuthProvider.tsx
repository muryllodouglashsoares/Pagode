import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { isSessionEnded } from '@pagode/contracts/errors';
import type {
  IpcError,
  LoginInput,
  PublicUser,
  RegisterInput,
  Result,
  UserSession,
} from '@pagode/contracts';
import { pagode } from '../lib/pagode';

export interface SessionNotice {
  message: string;
  email?: string;
}

export type AuthState =
  | { status: 'loading' }
  | { status: 'unavailable'; message: string }
  | { status: 'unauthenticated'; notice: SessionNotice | null }
  | { status: 'authenticated'; user: PublicUser };

export interface AuthContextValue {
  state: AuthState;
  /** Falso quando o sistema não tem cofre seguro (a sessão não é guardada). */
  secureStorage: boolean;
  login(input: LoginInput): Promise<Result<UserSession>>;
  register(input: RegisterInput): Promise<Result<UserSession>>;
  logout(): Promise<void>;
  /** Se o erro significa que a sessão acabou, volta ao login e devolve `true`. */
  endIfSessionError(error: IpcError): boolean;
  retry(): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth fora do AuthProvider');
  return ctx;
}

/** Revalida a sessão ao voltar o foco, no máximo a cada 60 s. */
const REVALIDATE_MS = 60_000;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const [secureStorage, setSecureStorage] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const emailRef = useRef<string | undefined>(undefined);
  const lastCheck = useRef(0);

  const applyError = useCallback((error: IpcError) => {
    setState(
      isSessionEnded(error.code)
        ? {
            status: 'unauthenticated',
            notice: {
              message: error.message,
              ...(emailRef.current ? { email: emailRef.current } : {}),
            },
          }
        : { status: 'unavailable', message: error.message },
    );
  }, []);

  // Restauração da sessão na abertura (e a cada "Tentar de novo").
  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    void (async () => {
      const info = await pagode().app.getInfo();
      if (!cancelled && info.ok) setSecureStorage(info.data.secureStorageAvailable);
      const res = await pagode().auth.getSession();
      if (cancelled) return;
      if (!res.ok) return applyError(res.error);
      if (res.data) {
        emailRef.current = res.data.user.email;
        setState({ status: 'authenticated', user: res.data.user });
      } else {
        setState({ status: 'unauthenticated', notice: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt, applyError]);

  // Detecta sessão encerrada/revogada enquanto o app ficou aberto.
  useEffect(() => {
    if (state.status !== 'authenticated') return;
    const onFocus = () => {
      const now = Date.now();
      if (now - lastCheck.current < REVALIDATE_MS) return;
      lastCheck.current = now;
      void pagode()
        .auth.getSession()
        .then((res) => {
          if (res.ok && res.data) setState({ status: 'authenticated', user: res.data.user });
          else if (res.ok) setState({ status: 'unauthenticated', notice: null });
          else if (isSessionEnded(res.error.code)) applyError(res.error);
          // Falha de rede: o indicador de conexão cuida; mantém a tela.
        });
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [state.status, applyError]);

  const enter = useCallback(async (call: Promise<Result<UserSession>>) => {
    const res = await call;
    if (res.ok) {
      emailRef.current = res.data.user.email;
      setState({ status: 'authenticated', user: res.data.user });
    }
    return res;
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      secureStorage,
      login: (input) => enter(pagode().auth.login(input)),
      register: (input) => enter(pagode().auth.register(input)),
      async logout() {
        await pagode().auth.logout();
        setState({ status: 'unauthenticated', notice: null });
      },
      endIfSessionError(error) {
        if (!isSessionEnded(error.code)) return false;
        applyError(error);
        return true;
      },
      retry: () => setAttempt((n) => n + 1),
    }),
    [state, secureStorage, enter, applyError],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
