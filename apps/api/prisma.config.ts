import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'prisma/config';

const envFile = resolve(import.meta.dirname, '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const migrationUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL ?? '';
// Migrações usam trava de sessão, que o pooler (PgBouncer) do Neon não garante.
// `prisma generate` (build) não acessa o banco: a trava vale só para comandos de migração.
if (process.argv.includes('migrate') && /@[^/]*-pooler\./.test(migrationUrl)) {
  throw new Error('MIGRATION_DATABASE_URL deve ser a conexão direta do Neon (host sem "-pooler").');
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    url: migrationUrl,
    // Só para `migrate diff` (CI): banco descartável onde as migrações são reexecutadas.
    ...(process.env.SHADOW_DATABASE_URL
      ? { shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL }
      : {}),
  },
});
