import type { FastifyInstance } from 'fastify';
import type { AuthHandlers } from './auth.handlers';

export interface PublicAuthRouteOptions {
  handlers: AuthHandlers;
  registerPerHour: number;
}

/** Rotas públicas: o limite por IP é aplicado pelo escopo que as registra. */
export async function authPublicRoutes(
  app: FastifyInstance,
  opts: PublicAuthRouteOptions,
): Promise<void> {
  app.post(
    '/register',
    { config: { rateLimit: { max: opts.registerPerHour, timeWindow: '1 hour' } } },
    opts.handlers.register,
  );
  app.post('/login', opts.handlers.login);
  app.post('/refresh', opts.handlers.refresh);
}

/** Rotas autenticadas (o guard já rodou). */
export async function authProtectedRoutes(
  app: FastifyInstance,
  opts: { handlers: AuthHandlers },
): Promise<void> {
  app.post('/logout', opts.handlers.logout);
}
