import { defineConfig } from 'prisma/config';

// A CLI usa o papel de migração (DDL). O runtime da API usa DATABASE_URL (somente DML).
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    url: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL ?? '',
  },
});
