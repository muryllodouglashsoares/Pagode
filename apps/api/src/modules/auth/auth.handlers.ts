import type { FastifyReply, FastifyRequest } from 'fastify';
import { CLIENT_HEADER } from '@pagode/contracts';
import { AppError } from '../../shared/errors';
import {
  CLIENT_PLATFORMS,
  CLIENT_VERSION_PATTERN,
  authResponseSchema,
  loginInputSchema,
  refreshInputSchema,
  refreshResponseSchema,
  registerInputSchema,
} from './auth.schemas';
import type { AuthService, ClientContext } from './auth.service';

function clientContext(request: FastifyRequest): ClientContext {
  const rawVersion = request.headers[CLIENT_HEADER];
  const rawOs = request.headers['x-pagode-platform'];
  const version = typeof rawVersion === 'string' ? rawVersion : undefined;
  const os = typeof rawOs === 'string' ? rawOs : undefined;
  return {
    ip: request.ip,
    appVersion: version && CLIENT_VERSION_PATTERN.test(version) ? version : undefined,
    os: os && (CLIENT_PLATFORMS as readonly string[]).includes(os) ? os : undefined,
  };
}

/**
 * Handlers (controllers): validam entrada, chamam o service e serializam a saída
 * pelo schema (campos internos nunca vazam). Sem regra de negócio aqui.
 */
export function createAuthHandlers(service: AuthService) {
  return {
    async register(request: FastifyRequest, reply: FastifyReply) {
      const input = registerInputSchema.parse(request.body);
      const result = await service.register(input, clientContext(request));
      return reply.code(201).send(authResponseSchema.parse(result));
    },

    async login(request: FastifyRequest, reply: FastifyReply) {
      const input = loginInputSchema.parse(request.body);
      const result = await service.login(input, clientContext(request));
      return reply.code(200).send(authResponseSchema.parse(result));
    },

    async refresh(request: FastifyRequest, reply: FastifyReply) {
      const { refreshToken } = refreshInputSchema.parse(request.body);
      const result = await service.refresh(refreshToken, clientContext(request));
      return reply.code(200).send(refreshResponseSchema.parse(result));
    },

    async logout(request: FastifyRequest, reply: FastifyReply) {
      if (!request.auth) throw new AppError('UNAUTHENTICATED', 401);
      await service.logout(request.auth);
      return reply.code(204).send();
    },
  };
}

export type AuthHandlers = ReturnType<typeof createAuthHandlers>;
