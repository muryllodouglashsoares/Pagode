import { randomUUID } from 'node:crypto';
import type { LoginInput, PublicUser, RegisterInput } from '@pagode/contracts';
import { normalizeEmail } from '@pagode/contracts';
import type { AccessTokenPayload } from '../../plugins/types';
import type { PasswordHasher } from '../../shared/crypto/password';
import { generateRefreshToken, hashRefreshToken } from '../../shared/crypto/tokens';
import { AppError } from '../../shared/errors';
import type { Clock } from '../../shared/time/clock';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_MS,
  SESSION_ABSOLUTE_TTL_MS,
} from './auth.constants';
import type { AuthRepository } from './auth.repository';
import type { LoginThrottle } from './login-throttle';

export interface ClientContext {
  appVersion?: string | undefined;
  os?: string | undefined;
  ip: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresIn: number;
}

export interface AuthResult extends TokenPair {
  user: PublicUser;
}

export interface SecurityLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface AuthServiceDeps {
  repo: AuthRepository;
  hasher: PasswordHasher;
  throttle: LoginThrottle;
  signAccessToken: (payload: AccessTokenPayload) => string;
  clock: Clock;
  log: SecurityLogger;
}

type UserRow = { id: string; email: string; displayName: string; createdAt: Date };

export const toPublicUser = (u: UserRow): PublicUser => ({
  id: u.id,
  email: u.email,
  displayName: u.displayName,
  createdAt: u.createdAt.toISOString(),
});

const isUniqueViolation = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'P2002';

export class AuthService {
  constructor(private readonly deps: AuthServiceDeps) {}

  async register(input: RegisterInput, ctx: ClientContext): Promise<AuthResult> {
    const { repo, hasher, clock } = this.deps;
    const email = normalizeEmail(input.email);
    const passwordHash = await hasher.hash(input.password);
    const refreshToken = generateRefreshToken();
    const now = clock();

    try {
      const created = await repo.createUserWithSession(
        { email, passwordHash, displayName: input.displayName.trim() },
        {
          familyId: randomUUID(),
          refreshTokenHash: hashRefreshToken(refreshToken),
          expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
          absoluteExpiresAt: new Date(now.getTime() + SESSION_ABSOLUTE_TTL_MS),
          appVersion: ctx.appVersion,
          os: ctx.os,
        },
      );
      const session = created.sessions[0];
      if (!session) throw new Error('sessão não criada');
      this.deps.log.info({ event: 'auth.register', userId: created.id }, 'cadastro');
      return this.buildResult(created, session.id, refreshToken);
    } catch (error) {
      // Sem verificação de e-mail (P-04), informar o conflito é inevitável (security.md §5.6);
      // a mitigação é o rate limit de cadastro.
      if (isUniqueViolation(error)) throw new AppError('EMAIL_ALREADY_REGISTERED', 409);
      throw error;
    }
  }

  async login(input: LoginInput, ctx: ClientContext): Promise<AuthResult> {
    const { repo, hasher, throttle, clock } = this.deps;
    const email = normalizeEmail(input.email);
    const key = `${email}|${ctx.ip}`;

    const gate = throttle.check(key);
    if (gate.blocked) {
      this.deps.log.warn(
        { event: 'auth.login.blocked' },
        'login bloqueado por excesso de tentativas',
      );
      throw new AppError('TOO_MANY_ATTEMPTS', 429, { retryAfterSeconds: gate.retryAfterSeconds });
    }

    const user = await repo.findUserByEmail(email);
    // Tempo igualado: com e-mail inexistente, executa um hash fictício (security.md §5.1).
    let valid = false;
    if (user) valid = await hasher.verify(user.passwordHash, input.password);
    else await hasher.burn(input.password);

    if (!user || !valid || user.disabledAt) {
      throttle.recordFailure(key);
      this.deps.log.warn({ event: 'auth.login.failure' }, 'login falhou');
      throw new AppError('INVALID_CREDENTIALS', 401);
    }
    throttle.reset(key);

    // Reajuste de parâmetros do argon2 sem o usuário perceber.
    if (hasher.needsRehash(user.passwordHash)) {
      await repo.updatePasswordHash(user.id, await hasher.hash(input.password));
    }

    const refreshToken = generateRefreshToken();
    const now = clock();
    const session = await repo.createSession({
      userId: user.id,
      familyId: randomUUID(),
      refreshTokenHash: hashRefreshToken(refreshToken),
      expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
      absoluteExpiresAt: new Date(now.getTime() + SESSION_ABSOLUTE_TTL_MS),
      appVersion: ctx.appVersion,
      os: ctx.os,
    });
    this.deps.log.info({ event: 'auth.login.success', userId: user.id }, 'login');
    return this.buildResult(user, session.id, refreshToken);
  }

  /** Rotação com detecção de reuso (security.md §5.2). */
  async refresh(refreshToken: string, ctx: ClientContext): Promise<TokenPair> {
    const { repo, clock } = this.deps;
    const now = clock();
    const current = await repo.findSessionByRefreshHash(hashRefreshToken(refreshToken));
    if (!current) throw new AppError('INVALID_REFRESH_TOKEN', 401);

    if (current.revokedAt) throw new AppError('SESSION_REVOKED', 401);

    if (current.rotatedAt) return this.handleReuse(current.familyId, current.userId);

    if (current.user.disabledAt || current.expiresAt <= now || current.absoluteExpiresAt <= now) {
      await repo.revokeFamily(current.familyId, 'expired', now);
      throw new AppError('SESSION_EXPIRED', 401);
    }

    const nextToken = generateRefreshToken();
    const expiresAt = new Date(
      Math.min(now.getTime() + REFRESH_TOKEN_TTL_MS, current.absoluteExpiresAt.getTime()),
    );
    const next = await repo.rotateSession(
      current.id,
      {
        userId: current.userId,
        familyId: current.familyId,
        refreshTokenHash: hashRefreshToken(nextToken),
        expiresAt,
        absoluteExpiresAt: current.absoluteExpiresAt, // herdado (teto de 90 dias)
        appVersion: ctx.appVersion ?? current.appVersion ?? undefined,
        os: ctx.os ?? current.os ?? undefined,
      },
      now,
    );
    // Outra requisição já rotacionou este mesmo token: é reuso.
    if (!next) return this.handleReuse(current.familyId, current.userId);

    return {
      accessToken: this.deps.signAccessToken({ sub: current.userId, sid: next.id }),
      refreshToken: nextToken,
      accessTokenExpiresIn: ACCESS_TOKEN_TTL_SECONDS,
    };
  }

  /** Revoga a família inteira (todas as rotações deste login). Idempotente. */
  async logout(auth: { userId: string; sessionId: string }): Promise<void> {
    const { repo, clock } = this.deps;
    const session = await repo.findSessionFamily(auth.sessionId, auth.userId);
    if (!session) return;
    await repo.revokeFamily(session.familyId, 'logout', clock());
    this.deps.log.info({ event: 'auth.logout', userId: auth.userId }, 'logout');
  }

  /** O token de acesso só vale se a sessão existir, for do mesmo usuário e não estiver revogada. */
  async validateAccess(payload: { sub: string; sid: string }): Promise<boolean> {
    const session = await this.deps.repo.findSessionForAccess(payload.sid);
    if (!session) return false;
    if (session.userId !== payload.sub) return false; // sub/sid forjados em conjunto
    if (session.revokedAt) return false;
    if (session.absoluteExpiresAt <= this.deps.clock()) return false;
    if (session.user.disabledAt) return false;
    return true;
  }

  private async handleReuse(familyId: string, userId: string): Promise<never> {
    await this.deps.repo.revokeFamily(familyId, 'refresh_reuse', this.deps.clock());
    this.deps.log.warn(
      { event: 'auth.refresh.reuse', userId },
      'reuso de refresh token: família revogada',
    );
    throw new AppError('SESSION_REVOKED', 401);
  }

  private buildResult(user: UserRow, sessionId: string, refreshToken: string): AuthResult {
    return {
      user: toPublicUser(user),
      accessToken: this.deps.signAccessToken({ sub: user.id, sid: sessionId }),
      refreshToken,
      accessTokenExpiresIn: ACCESS_TOKEN_TTL_SECONDS,
    };
  }
}
