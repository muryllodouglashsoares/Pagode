import { buildApp } from './app';
import { ConfigError, loadConfig } from './config/env';
import { createPrismaClient } from './shared/db/client';

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }

  const prisma = createPrismaClient(config.databaseUrl);
  const app = await buildApp({ config, prisma });

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'encerrando');
    try {
      await app.close();
      await prisma.$disconnect();
      process.exit(0);
    } catch (error) {
      app.log.error({ err: error }, 'falha ao encerrar');
      process.exit(1);
    }
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: config.host, port: config.port });
}

main().catch((error: unknown) => {
  console.error(
    'Falha ao iniciar a API:',
    error instanceof Error ? error.message : 'erro desconhecido',
  );
  process.exit(1);
});
