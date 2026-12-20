import type { FastifyReply, FastifyRequest } from 'fastify';
import { meResponseSchema } from '@pagode/contracts';
import { AppError } from '../../shared/errors';
import type { UsersService } from './users.service';

export function createUsersHandlers(service: UsersService) {
  return {
    async me(request: FastifyRequest, reply: FastifyReply) {
      if (!request.auth) throw new AppError('UNAUTHENTICATED', 401);
      const user = await service.getProfile(request.auth.userId);
      return reply.send(meResponseSchema.parse({ user }));
    },
  };
}
export type UsersHandlers = ReturnType<typeof createUsersHandlers>;
