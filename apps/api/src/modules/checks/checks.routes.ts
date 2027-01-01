import type { FastifyInstance } from 'fastify';
import type { ChecksHandlers } from './checks.handlers';

/** Registradas no escopo autenticado, sob `/v1/monitors`. */
export async function checksRoutes(
  app: FastifyInstance,
  opts: { handlers: ChecksHandlers; requestsPerMinute: number },
): Promise<void> {
  // Cada pedido gera tráfego de saída: limite próprio (security.md S-11).
  const limited = {
    config: { rateLimit: { max: opts.requestsPerMinute, timeWindow: '1 minute' } },
  };
  app.post('/:id/checks', limited, opts.handlers.create);
  app.get('/:id/checks/:checkId', opts.handlers.get);
}
