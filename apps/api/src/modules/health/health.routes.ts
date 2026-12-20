import type { FastifyInstance } from 'fastify';
import { healthResponseSchema } from '@pagode/contracts';
import { sendProblem } from '../../shared/http/problem';

/**
 * `/health`: liveness, não toca o banco e não expõe detalhes internos.
 * `/ready`: readiness, faz `SELECT 1`; falha vira 503 genérico.
 */
export async function healthRoutes(app: FastifyInstance): Promise<void> {
  const noLimit = { config: { rateLimit: false } } as const;

  app.get('/health', noLimit, async () => healthResponseSchema.parse({ status: 'ok' }));

  app.get('/ready', noLimit, async (request, reply) => {
    try {
      await app.prisma.$queryRaw`SELECT 1`;
      return healthResponseSchema.parse({ status: 'ok' });
    } catch (error) {
      request.log.error({ err: error }, 'readiness falhou');
      return sendProblem(reply, 503, 'SERVICE_UNAVAILABLE');
    }
  });
}
