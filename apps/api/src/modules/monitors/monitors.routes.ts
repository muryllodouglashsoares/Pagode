import type { FastifyInstance } from 'fastify';
import type { MonitorsHandlers } from './monitors.handlers';

/** Registradas no escopo autenticado (guard + limite por usuário). */
export async function monitorsRoutes(
  app: FastifyInstance,
  opts: { handlers: MonitorsHandlers; writesPerMinute: number },
): Promise<void> {
  // Criar e editar disparam resolução DNS: limite próprio (security.md S-11).
  const writes = { config: { rateLimit: { max: opts.writesPerMinute, timeWindow: '1 minute' } } };
  const { handlers } = opts;
  app.get('/', handlers.list);
  app.post('/', writes, handlers.create);
  app.get('/:id', handlers.get);
  app.patch('/:id', writes, handlers.update);
  app.delete('/:id', handlers.remove);
  app.post('/:id/pause', handlers.pause);
  app.post('/:id/resume', handlers.resume);
}
