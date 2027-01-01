import { randomUUID } from 'node:crypto';
import type { Writable } from 'node:stream';
import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from './config/env';
import { requireClientVersion } from './plugins/client-version';
import { trustHops } from './plugins/trust-proxy';
import { authGuard } from './plugins/auth-guard';
import { errors } from './plugins/errors';
import { jwt } from './plugins/jwt';
import './plugins/types';
import { createAuthHandlers } from './modules/auth/auth.handlers';
import { AuthRepository } from './modules/auth/auth.repository';
import { authProtectedRoutes, authPublicRoutes } from './modules/auth/auth.routes';
import { AuthService } from './modules/auth/auth.service';
import { ACCESS_TOKEN_TTL_SECONDS } from './modules/auth/auth.constants';
import { LoginThrottle } from './modules/auth/login-throttle';
import { createChecksHandlers } from './modules/checks/checks.handlers';
import { ChecksRepository } from './modules/checks/checks.repository';
import { checksRoutes } from './modules/checks/checks.routes';
import { ChecksService } from './modules/checks/checks.service';
import { healthRoutes } from './modules/health/health.routes';
import { systemResolver } from './modules/monitors/destination-policy';
import type { HostResolver } from './modules/monitors/destination-policy';
import { createMonitorsHandlers } from './modules/monitors/monitors.handlers';
import { MonitorsRepository } from './modules/monitors/monitors.repository';
import { monitorsRoutes } from './modules/monitors/monitors.routes';
import { MonitorsService } from './modules/monitors/monitors.service';
import { createUsersHandlers } from './modules/users/users.handlers';
import { UsersRepository } from './modules/users/users.repository';
import { usersRoutes } from './modules/users/users.routes';
import { UsersService } from './modules/users/users.service';
import { createPasswordHasher } from './shared/crypto/password';
import type { PasswordHasher } from './shared/crypto/password';
import type { Db } from './shared/db/client';
import { systemClock } from './shared/time/clock';
import type { Clock } from './shared/time/clock';

export interface BuildAppDeps {
  config: AppConfig;
  prisma: Db;
  clock?: Clock;
  hasher?: PasswordHasher;
  /** Resolução DNS usada pela política de destino (injetável nos testes). */
  resolveHost?: HostResolver;
  /** Destino dos logs (testes capturam para checar mascaramento). */
  logStream?: Writable;
}

/** Campos mascarados em qualquer log (security.md §6). */
export const LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'authorization',
  'cookie',
  'password',
  'newPassword',
  'code',
  'refreshToken',
  'accessToken',
  '*.password',
  '*.newPassword',
  '*.code',
  '*.refreshToken',
  '*.accessToken',
];

export async function buildApp(deps: BuildAppDeps): Promise<FastifyInstance> {
  const { config, prisma } = deps;
  const clock = deps.clock ?? systemClock;

  const app = Fastify({
    logger: {
      level: config.logLevel,
      redact: { paths: LOG_REDACT_PATHS, censor: '[REDACTED]' },
      ...(deps.logStream ? { stream: deps.logStream } : {}),
    },
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    bodyLimit: 64 * 1024, // 64 KB (product-scope.md §11)
    trustProxy:
      typeof config.trustProxy === 'number' ? trustHops(config.trustProxy) : config.trustProxy,
  });

  // Só `application/json` é aceito em corpos (security.md §10); o Fastify vem com `text/plain` por padrão.
  app.removeContentTypeParser('text/plain');

  app.decorate('prisma', prisma);
  app.addHook('onSend', async (request, reply) => {
    void reply.header('x-request-id', request.id);
  });

  // Sem CORS de propósito: o único cliente é o processo principal do Electron (security.md §10).
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"] },
    },
    strictTransportSecurity: config.isProduction
      ? { maxAge: 15_552_000, includeSubDomains: true }
      : false,
  });
  await app.register(errors);
  if (config.minClientVersion) requireClientVersion(app, config.minClientVersion);
  await app.register(jwt, {
    secret: config.jwtSecret,
    accessTokenTtlSeconds: ACCESS_TOKEN_TTL_SECONDS,
  });

  // ── composição (repositories → services → handlers) ──
  const throttle = new LoginThrottle(
    {
      maxFailures: config.limits.loginMaxFailures,
      windowMs: config.limits.loginWindowSeconds * 1000,
    },
    clock,
  );
  const authService = new AuthService({
    repo: new AuthRepository(prisma),
    hasher: deps.hasher ?? createPasswordHasher(),
    throttle,
    signAccessToken: (payload) => app.signAccessToken(payload),
    clock,
    log: {
      info: (obj, msg) => app.log.info(obj, msg),
      warn: (obj, msg) => app.log.warn(obj, msg),
    },
  });
  const authHandlers = createAuthHandlers(authService);
  const usersHandlers = createUsersHandlers(new UsersService(new UsersRepository(prisma)));

  const monitorsHandlers = createMonitorsHandlers(
    new MonitorsService(
      new MonitorsRepository(prisma),
      config.limits.monitorsPerUser,
      deps.resolveHost ?? systemResolver,
      clock,
    ),
  );

  const checksHandlers = createChecksHandlers(new ChecksService(new ChecksRepository(prisma)));

  await app.register(authGuard, { authService });

  // ── rotas sem limite e sem autenticação ──
  await app.register(healthRoutes);

  // ── escopo público: limite por IP ──
  await app.register(async (scope) => {
    await scope.register(rateLimit, {
      global: true,
      max: config.limits.publicPerMinute,
      timeWindow: '1 minute',
      keyGenerator: (request) => request.ip,
    });
    await scope.register(authPublicRoutes, {
      prefix: '/v1/auth',
      handlers: authHandlers,
      registerPerHour: config.limits.registerPerHour,
    });
  });

  // ── escopo autenticado: guard primeiro, depois limite por usuário ──
  await app.register(async (scope) => {
    scope.addHook('onRequest', app.authenticate);
    await scope.register(rateLimit, {
      global: true,
      hook: 'preHandler',
      max: config.limits.userPerMinute,
      timeWindow: '1 minute',
      keyGenerator: (request) => request.auth?.userId ?? request.ip,
    });
    await scope.register(authProtectedRoutes, { prefix: '/v1/auth', handlers: authHandlers });
    await scope.register(usersRoutes, { prefix: '/v1', handlers: usersHandlers });
    await scope.register(monitorsRoutes, {
      prefix: '/v1/monitors',
      handlers: monitorsHandlers,
      writesPerMinute: config.limits.monitorWritesPerMinute,
    });
    await scope.register(checksRoutes, {
      prefix: '/v1/monitors',
      handlers: checksHandlers,
      requestsPerMinute: config.limits.monitorChecksPerMinute,
    });
  });

  return app;
}
