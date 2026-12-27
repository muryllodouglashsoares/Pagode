import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  createMonitorSchema,
  listMonitorsQuerySchema,
  monitorIdSchema,
  monitorListResponseSchema,
  monitorResponseSchema,
  updateMonitorSchema,
} from '@pagode/contracts';
import { AppError } from '../../shared/errors';
import type { MonitorsService } from './monitors.service';

/** O dono vem SEMPRE da sessão autenticada, nunca do corpo, da query ou da URL. */
function ownerId(request: FastifyRequest): string {
  if (!request.auth) throw new AppError('UNAUTHENTICATED', 401);
  return request.auth.userId;
}

function monitorId(request: FastifyRequest): string {
  const parsed = monitorIdSchema.safeParse((request.params as { id?: unknown }).id);
  if (!parsed.success) throw new AppError('NOT_FOUND', 404);
  return parsed.data;
}

export function createMonitorsHandlers(service: MonitorsService) {
  const send = (reply: FastifyReply, monitor: unknown, status = 200) =>
    reply.code(status).send(monitorResponseSchema.parse({ monitor }));

  return {
    async list(request: FastifyRequest, reply: FastifyReply) {
      const { state } = listMonitorsQuerySchema.parse(request.query);
      const result = await service.list(ownerId(request), state);
      return reply.send(monitorListResponseSchema.parse(result));
    },
    async get(request: FastifyRequest, reply: FastifyReply) {
      return send(reply, await service.get(ownerId(request), monitorId(request)));
    },
    async create(request: FastifyRequest, reply: FastifyReply) {
      const input = createMonitorSchema.parse(request.body);
      return send(reply, await service.create(ownerId(request), input), 201);
    },
    async update(request: FastifyRequest, reply: FastifyReply) {
      const id = monitorId(request);
      const input = updateMonitorSchema.parse(request.body);
      return send(reply, await service.update(ownerId(request), id, input));
    },
    async pause(request: FastifyRequest, reply: FastifyReply) {
      return send(reply, await service.setPaused(ownerId(request), monitorId(request), true));
    },
    async resume(request: FastifyRequest, reply: FastifyReply) {
      return send(reply, await service.setPaused(ownerId(request), monitorId(request), false));
    },
    async remove(request: FastifyRequest, reply: FastifyReply) {
      await service.delete(ownerId(request), monitorId(request));
      return reply.code(204).send();
    },
  };
}

export type MonitorsHandlers = ReturnType<typeof createMonitorsHandlers>;
