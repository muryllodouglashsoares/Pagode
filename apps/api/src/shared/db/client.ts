import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client';

export type Db = PrismaClient;

const LOCAL_DB_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Em produção, banco remoto só com TLS. */
export function usesTlsOrIsLocal(value: string): boolean {
  try {
    const url = new URL(value);
    if (LOCAL_DB_HOSTS.has(url.hostname)) return true;
    return ['require', 'verify-ca', 'verify-full'].includes(url.searchParams.get('sslmode') ?? '');
  } catch {
    return false;
  }
}

/**
 * O `pg` trata `require` e `verify-ca` como `verify-full`, mas avisa que isso vai mudar.
 * Fixar `verify-full` mantém a verificação do certificado em versões futuras.
 */
export function strictSslMode(connectionString: string): string {
  return connectionString.replace(/([?&]sslmode=)(require|verify-ca)(?=&|$)/, '$1verify-full');
}

export function createPrismaClient(connectionString: string, poolMax = 10): Db {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: strictSslMode(connectionString),
      max: poolMax,
      // O padrão do `pg` é esperar para sempre. A folga cobre o "despertar" do Neon.
      connectionTimeoutMillis: 10_000,
      // Devolve conexões ociosas antes de o provedor derrubá-las.
      idleTimeoutMillis: 30_000,
      // Limite no cliente: o pooler do Neon não aceita `statement_timeout` na abertura.
      query_timeout: 15_000,
    }),
  });
}

/** Confirma que o banco responde, com tentativas (usado antes de abrir a porta). */
export async function waitForDatabase(db: Db, attempts = 3, delayMs = 2_000): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await db.$queryRaw`SELECT 1`;
      return;
    } catch (error) {
      if (attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
