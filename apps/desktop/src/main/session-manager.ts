import {
  ERROR_MESSAGES,
  authResponseSchema,
  fail,
  isSessionEnded,
  meResponseSchema,
  ok,
  refreshResponseSchema,
  userSessionSchema,
} from '@pagode/contracts';
import type {
  ErrorCode,
  IpcError,
  LoginInput,
  PublicUser,
  RegisterInput,
  Result,
  UserSession,
} from '@pagode/contracts';
import type { ApiClient, ApiRequest } from './api-client';
import type { TokenStore } from './token-store';

export interface SessionLogger {
  warn(message: string): void;
}

const failWith = (code: ErrorCode): Result<never> => fail({ code, message: ERROR_MESSAGES[code] });

/**
 * Dono da sessão no desktop. Os tokens vivem SÓ aqui (processo principal):
 *  - access token: memória;
 *  - refresh token: memória + cofre do sistema (via TokenStore).
 * O renderer só recebe `UserSession` (sem tokens), filtrada por schema.
 */
export class SessionManager {
  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  private user: PublicUser | null = null;
  private restored = false;
  private refreshing: Promise<Result<void>> | null = null;

  constructor(
    private readonly api: ApiClient,
    private readonly store: TokenStore,
    private readonly log: SessionLogger,
  ) {}

  isSecureStorageAvailable(): boolean {
    return this.store.isSecure();
  }

  async register(input: RegisterInput): Promise<Result<UserSession>> {
    return this.startSession(
      await this.api.request({
        method: 'POST',
        path: '/v1/auth/register',
        body: input,
        schema: authResponseSchema,
      }),
    );
  }

  async login(input: LoginInput): Promise<Result<UserSession>> {
    return this.startSession(
      await this.api.request({
        method: 'POST',
        path: '/v1/auth/login',
        body: input,
        schema: authResponseSchema,
      }),
    );
  }

  /**
   * Revoga no servidor e limpa o armazenamento local. Se o servidor estiver inacessível,
   * o local é limpo mesmo assim (o app nunca mais usa aquele token); a sessão remota
   * expira sozinha pelo prazo normal.
   */
  async logout(): Promise<Result<void>> {
    if (this.accessToken || this.refreshToken) {
      const res = await this.authed({
        method: 'POST',
        path: '/v1/auth/logout',
        schema: null,
      });
      if (!res.ok && !isSessionEnded(res.error.code) && res.error.code !== 'UNAUTHENTICATED') {
        this.log.warn('logout: revogação remota não confirmada; sessão local encerrada');
      }
    }
    await this.endSession();
    return ok(undefined);
  }

  /**
   * Restaura (na primeira chamada) e valida a sessão no servidor.
   * `null` = não há sessão. Falha de rede NÃO apaga o token guardado.
   */
  async getSession(): Promise<Result<UserSession | null>> {
    if (!this.restored) {
      this.restored = true;
      this.refreshToken = await this.store.load();
    }
    if (!this.refreshToken && !this.accessToken) return ok(null);

    const me = await this.authed({ method: 'GET', path: '/v1/me', schema: meResponseSchema });
    if (!me.ok) {
      if (me.error.code === 'NETWORK_ERROR' || me.error.code === 'TIMEOUT') {
        this.restored = this.refreshToken !== null; // permite nova tentativa de restauração
      }
      return me;
    }
    this.user = me.data.user;
    return ok(userSessionSchema.parse({ user: me.data.user }));
  }

  /** Requisição autenticada para os demais módulos do processo principal. */
  request<T>(req: Omit<ApiRequest<T>, 'accessToken'>): Promise<Result<T>> {
    return this.authed(req);
  }

  // ── internos ──────────────────────────────────────────────────────────────

  private async startSession(
    res: Result<{ user: PublicUser; accessToken: string; refreshToken: string }>,
  ): Promise<Result<UserSession>> {
    if (!res.ok) return res;
    this.accessToken = res.data.accessToken;
    this.refreshToken = res.data.refreshToken;
    this.user = res.data.user;
    this.restored = true;
    await this.persist();
    return ok(userSessionSchema.parse({ user: res.data.user }));
  }

  private async persist(): Promise<void> {
    if (!this.refreshToken) return;
    try {
      await this.store.save(this.refreshToken);
    } catch {
      this.log.warn('não foi possível gravar a sessão no armazenamento seguro');
    }
  }

  private async endSession(): Promise<void> {
    this.accessToken = null;
    this.refreshToken = null;
    this.user = null;
    this.restored = true;
    try {
      await this.store.clear();
    } catch {
      this.log.warn('não foi possível limpar o armazenamento local da sessão');
    }
  }

  /** Requisição autenticada: renova o token uma vez ao receber 401 (architecture.md §4). */
  private async authed<T>(req: Omit<ApiRequest<T>, 'accessToken'>): Promise<Result<T>> {
    if (!this.accessToken) {
      const renewed = await this.refresh();
      if (!renewed.ok) return renewed;
    }
    let res = await this.api.request({ ...req, accessToken: this.accessToken ?? undefined });
    if (res.ok || res.error.code !== 'UNAUTHENTICATED') return res;

    const renewed = await this.refresh();
    if (!renewed.ok) return renewed;
    res = await this.api.request({ ...req, accessToken: this.accessToken ?? undefined });
    if (!res.ok && res.error.code === 'UNAUTHENTICATED') {
      await this.endSession();
      return failWith('SESSION_EXPIRED');
    }
    return res;
  }

  /** Renovação em single-flight: chamadas simultâneas esperam a mesma requisição. */
  private refresh(): Promise<Result<void>> {
    this.refreshing ??= this.doRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async doRefresh(): Promise<Result<void>> {
    if (!this.refreshToken) {
      await this.endSession();
      return failWith('SESSION_EXPIRED');
    }
    const res = await this.api.request({
      method: 'POST',
      path: '/v1/auth/refresh',
      body: { refreshToken: this.refreshToken },
      schema: refreshResponseSchema,
    });
    if (res.ok) {
      this.accessToken = res.data.accessToken;
      this.refreshToken = res.data.refreshToken;
      await this.persist();
      return ok(undefined);
    }
    if (isSessionEnded(res.error.code) || res.error.code === 'UNAUTHENTICATED') {
      await this.endSession();
      return failWith(res.error.code === 'SESSION_REVOKED' ? 'SESSION_REVOKED' : 'SESSION_EXPIRED');
    }
    return fail(res.error as IpcError);
  }
}
