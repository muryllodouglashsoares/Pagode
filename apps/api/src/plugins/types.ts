import type { Db } from '../shared/db/client';

export interface AccessTokenPayload {
  sub: string;
  sid: string;
}

export interface AuthContext {
  userId: string;
  sessionId: string;
}

declare module 'fastify' {
  interface FastifyInstance {
    prisma: Db;
    signAccessToken(payload: AccessTokenPayload): string;
    authenticate(request: FastifyRequest): Promise<void>;
  }
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: AccessTokenPayload;
    user: AccessTokenPayload;
  }
}
