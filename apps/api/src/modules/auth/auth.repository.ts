import type { Db } from '../../shared/db/client';

export interface NewSession {
  userId: string;
  familyId: string;
  refreshTokenHash: Uint8Array<ArrayBuffer>;
  expiresAt: Date;
  absoluteExpiresAt: Date;
  appVersion?: string | undefined;
  os?: string | undefined;
}

export type RevokeReason = 'logout' | 'password_reset' | 'refresh_reuse' | 'expired' | 'admin';

/** Única camada que fala com o Prisma para identidade e sessões. */
export class AuthRepository {
  constructor(private readonly db: Db) {}

  findUserByEmail(email: string) {
    return this.db.user.findUnique({ where: { email } });
  }

  /** Usuário e primeira sessão na mesma transação (nenhum usuário "sem sessão" em caso de falha). */
  createUserWithSession(
    user: { email: string; passwordHash: string; displayName: string },
    session: Omit<NewSession, 'userId'>,
  ) {
    return this.db.user.create({
      data: {
        ...user,
        sessions: { create: { ...session } },
      },
      include: { sessions: true },
    });
  }

  createSession(data: NewSession) {
    return this.db.session.create({ data });
  }

  findSessionByRefreshHash(hash: Uint8Array<ArrayBuffer>) {
    return this.db.session.findUnique({
      where: { refreshTokenHash: hash },
      include: { user: { select: { id: true, disabledAt: true } } },
    });
  }

  findSessionForAccess(sessionId: string) {
    return this.db.session.findUnique({
      where: { id: sessionId },
      select: {
        id: true,
        userId: true,
        revokedAt: true,
        absoluteExpiresAt: true,
        user: { select: { disabledAt: true } },
      },
    });
  }

  /**
   * Rotação atômica: só uma requisição consegue marcar o token como rotacionado.
   * Retorna `null` quando outra requisição já o usou (tratado como reuso).
   */
  async rotateSession(oldId: string, next: NewSession, now: Date) {
    return this.db.$transaction(async (tx) => {
      const claimed = await tx.session.updateMany({
        where: { id: oldId, rotatedAt: null, revokedAt: null },
        data: { rotatedAt: now, lastUsedAt: now },
      });
      if (claimed.count !== 1) return null;
      return tx.session.create({ data: { ...next, lastUsedAt: now } });
    });
  }

  async revokeFamily(familyId: string, reason: RevokeReason, now: Date): Promise<number> {
    const result = await this.db.session.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: now, revokedReason: reason },
    });
    return result.count;
  }

  findSessionFamily(sessionId: string, userId: string) {
    return this.db.session.findFirst({
      where: { id: sessionId, userId },
      select: { familyId: true },
    });
  }

  async updatePasswordHash(userId: string, passwordHash: string): Promise<void> {
    await this.db.user.update({ where: { id: userId }, data: { passwordHash } });
  }
}
