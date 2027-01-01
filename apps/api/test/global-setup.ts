import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

const root = resolve(import.meta.dirname, '../../..');
if (existsSync(resolve(root, '.env'))) process.loadEnvFile(resolve(root, '.env'));

/**
 * Recria o esquema do banco de TESTES a partir das migrações versionadas, a cada execução.
 * Serve também como verificação de que as migrações rodam do zero (reprodutibilidade).
 * O fluxo oficial continua sendo `prisma migrate deploy`.
 */
export default async function setup(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL_TEST;
  if (!url || !process.env.DATABASE_URL_TEST) {
    throw new Error(
      'Defina MIGRATION_DATABASE_URL_TEST e DATABASE_URL_TEST (veja .env.example). ' +
        'Suba o banco com `docker compose up -d` e rode `pnpm setup:env`.',
    );
  }
  const dir = resolve(import.meta.dirname, '../prisma/migrations');
  const migrations = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(
      'DROP TABLE IF EXISTS "check_requests", "check_results", "monitors", "sessions", "users" CASCADE',
    );
    await client.query(
      'DROP TYPE IF EXISTS "monitor_method", "check_outcome", "failure_kind", "check_request_status"',
    );
    for (const name of migrations) {
      await client.query(readFileSync(resolve(dir, name, 'migration.sql'), 'utf8'));
    }
  } finally {
    await client.end();
  }
}
