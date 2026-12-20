import fp from 'fastify-plugin';
import fastifyJwt from '@fastify/jwt';
import type { FastifyInstance } from 'fastify';
import type { AccessTokenPayload } from './types';

export interface JwtPluginOptions {
  secret: string;
  accessTokenTtlSeconds: number;
}

/**
 * Access token HS256 (DT-05). O algoritmo é FIXADO na verificação: `alg: none`
 * e qualquer outro algoritmo são rejeitados (security.md §5.2).
 */
async function jwtPlugin(app: FastifyInstance, opts: JwtPluginOptions): Promise<void> {
  await app.register(fastifyJwt, {
    secret: opts.secret,
    sign: { algorithm: 'HS256', expiresIn: `${opts.accessTokenTtlSeconds}s` },
    verify: { algorithms: ['HS256'] },
  });
  app.decorate('signAccessToken', (payload: AccessTokenPayload) => app.jwt.sign(payload));
}

export const jwt = fp(jwtPlugin, { name: 'pagode-jwt' });
