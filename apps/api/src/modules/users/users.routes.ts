import type { FastifyInstance } from 'fastify';
import type { UsersHandlers } from './users.handlers';

export async function usersRoutes(
  app: FastifyInstance,
  opts: { handlers: UsersHandlers },
): Promise<void> {
  app.get('/me', opts.handlers.me);
}
