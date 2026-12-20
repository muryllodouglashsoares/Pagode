import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AppError } from '../shared/errors';
import type { AuthService } from '../modules/auth/auth.service';

export interface AuthGuardOptions {
  authService: AuthService;
}

/**
 * Exige JWT válido E sessão não revogada (security.md §7). O `userId` vem sempre
 * do token, nunca do corpo ou da URL.
 */
async function authGuardPlugin(app: FastifyInstance, opts: AuthGuardOptions): Promise<void> {
  app.decorateRequest('auth', undefined);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    try {
      await request.jwtVerify();
    } catch {
      throw new AppError('UNAUTHENTICATED', 401);
    }
    const sub = typeof request.user?.sub === 'string' ? request.user.sub : '';
    const sid = typeof request.user?.sid === 'string' ? request.user.sid : '';
    if (!sub || !sid) throw new AppError('UNAUTHENTICATED', 401);

    const ok = await opts.authService.validateAccess({ sub, sid });
    if (!ok) throw new AppError('UNAUTHENTICATED', 401);
    request.auth = { userId: sub, sessionId: sid };
  });
}

export const authGuard = fp(authGuardPlugin, {
  name: 'pagode-auth-guard',
  dependencies: ['pagode-jwt'],
});
