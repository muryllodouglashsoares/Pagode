import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  checkIdSchema,
  checkResponseSchema,
  monitorIdSchema,
  requestCheckSchema,
} from '@pagode/contracts';
import { AppError } from '../../shared/errors';
import type { ChecksService } from './checks.service';

/** Dono vem da sessão; IDs malformados respondem como inexistentes. */
function context(request: FastifyRequest) {
  if (!request.auth) throw new AppError('UNAUTHENTICATED', 401);
  const params = request.params as { id?: unknown; checkId?: unknown };
  const monitorId = monitorIdSchema.safeParse(params.id);
  if (!monitorId.success) throw new AppError('NOT_FOUND', 404);
  return { userId: request.auth.userId, monitorId: monitorId.data, checkId: params.checkId };
}

export function createChecksHandlers(service: ChecksService) {
  return {
    async create(request: FastifyRequest, reply: FastifyReply) {
      const { userId, monitorId } = context(request);
      requestCheckSchema.parse(request.body ?? {});
      const check = await service.request(userId, monitorId);
      return reply.code(202).send(checkResponseSchema.parse({ check }));
    },
    async get(request: FastifyRequest, reply: FastifyReply) {
      const { userId, monitorId, checkId } = context(request);
      const id = checkIdSchema.safeParse(checkId);
      if (!id.success) throw new AppError('NOT_FOUND', 404);
      const check = await service.get(userId, monitorId, id.data);
      return reply.send(checkResponseSchema.parse({ check }));
    },
  };
}

export type ChecksHandlers = ReturnType<typeof createChecksHandlers>;
