import { createPrismaClient, waitForDatabase } from '@pagode/api/db';
import { pino } from 'pino';
import { ConfigError, loadWorkerConfig } from './config';
import { CheckQueue } from './persistence/check-queue';
import { Runner } from './runner';

/** Abaixo dos 30 s que os provedores costumam esperar antes de matar o processo. */
const SHUTDOWN_GRACE_MS = 20_000;
const SHUTDOWN_LIMIT_MS = 25_000;

async function main(): Promise<void> {
  const config = loadWorkerConfig();
  const log = pino({ level: config.logLevel, base: { service: 'pagode-worker' } });
  const prisma = createPrismaClient(config.databaseUrl, config.databasePoolMax);

  // Falha fora das verificações: registra e sai, para o supervisor reiniciar limpo.
  const fatal = (error: unknown) => {
    log.fatal({ err: error }, 'erro não tratado');
    process.exit(1);
  };
  process.on('uncaughtException', fatal);
  process.on('unhandledRejection', fatal);

  await waitForDatabase(prisma);
  const runner = new Runner({
    queue: new CheckQueue(prisma),
    concurrency: config.concurrency,
    pollIntervalMs: config.pollIntervalMs,
    log,
  });

  const shutdown = async (signal: string): Promise<void> => {
    log.info({ signal }, 'encerrando');
    setTimeout(() => process.exit(1), SHUTDOWN_LIMIT_MS).unref();
    try {
      await runner.stop(SHUTDOWN_GRACE_MS);
      await prisma.$disconnect();
      process.exit(0);
    } catch (error) {
      log.error({ err: error }, 'falha ao encerrar');
      process.exit(1);
    }
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  runner.start();
  log.info({ concurrency: config.concurrency }, 'worker iniciado');
}

main().catch((error: unknown) => {
  console.error(
    error instanceof ConfigError
      ? error.message
      : `Falha ao iniciar o worker: ${error instanceof Error ? error.message : 'erro desconhecido'}`,
  );
  process.exit(1);
});
