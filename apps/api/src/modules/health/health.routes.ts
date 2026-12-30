import type { FastifyInstance } from 'fastify';
import { healthResponseSchema } from '@pagode/contracts';
import { sendProblem } from '../../shared/http/problem';

/** Menor que os 5 s que o Render espera por um health check. */
const READY_TIMEOUT_MS = 4_000;

async function withTimeout<T>(work: PromiseLike<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('tempo esgotado')), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `/health`: liveness, não toca o banco e não expõe detalhes internos.
 * `/ready`: readiness, faz `SELECT 1`; falha vira 503 genérico.
 */
export async function healthRoutes(app: FastifyInstance): Promise<void> {
  const noLimit = { config: { rateLimit: false } } as const;

  app.get('/health', noLimit, async () => healthResponseSchema.parse({ status: 'ok' }));

  app.get('/ready', noLimit, async (request, reply) => {
    try {
      await withTimeout(app.prisma.$queryRaw`SELECT 1`, READY_TIMEOUT_MS);
      return healthResponseSchema.parse({ status: 'ok' });
    } catch (error) {
      request.log.error({ err: error }, 'readiness falhou');
      return sendProblem(reply, 503, 'SERVICE_UNAVAILABLE');
    }
  });
}
