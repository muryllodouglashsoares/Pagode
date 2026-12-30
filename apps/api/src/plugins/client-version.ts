import type { FastifyInstance } from 'fastify';
import { CLIENT_HEADER } from '@pagode/contracts';
import { AppError } from '../shared/errors';

const VERSION = /^(\d+)\.(\d+)\.(\d+)/;

export function isOlderVersion(version: string, minimum: string): boolean {
  const a = VERSION.exec(version);
  const b = VERSION.exec(minimum);
  if (!a || !b) return true;
  for (let i = 1; i <= 3; i++) {
    const diff = Number(a[i]) - Number(b[i]);
    if (diff !== 0) return diff < 0;
  }
  return false;
}

/**
 * Recusa (426) versões do desktop que não são mais compatíveis com a API. É uma regra de
 * compatibilidade, não de segurança: o cabeçalho é informado pelo próprio cliente.
 */
export function requireClientVersion(app: FastifyInstance, minimum: string): void {
  app.addHook('onRequest', async (request) => {
    if (!request.url.startsWith('/v1/')) return;
    const version = request.headers[CLIENT_HEADER];
    if (typeof version !== 'string' || isOlderVersion(version, minimum)) {
      throw new AppError('UPGRADE_REQUIRED', 426);
    }
  });
}
