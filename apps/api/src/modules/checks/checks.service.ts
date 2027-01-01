import type { Check } from '@pagode/contracts';
import { AppError } from '../../shared/errors';
import type { ChecksRepository } from './checks.repository';

const notFound = () => new AppError('NOT_FOUND', 404);

/** A API só registra e consulta pedidos; quem faz a requisição HTTP é o worker. */
export class ChecksService {
  constructor(private readonly repo: ChecksRepository) {}

  async request(userId: string, monitorId: string): Promise<Check> {
    const id = await this.repo.enqueue(userId, monitorId);
    if (id) return this.get(userId, monitorId, id);

    const monitor = await this.repo.findMonitor(userId, monitorId);
    if (!monitor) throw notFound();
    throw new AppError(monitor.isPaused ? 'MONITOR_PAUSED' : 'CHECK_IN_PROGRESS', 409);
  }

  async get(userId: string, monitorId: string, checkId: string): Promise<Check> {
    const row = await this.repo.find(userId, monitorId, checkId);
    if (!row) throw notFound();
    const { result } = row;
    return {
      id: row.id,
      monitorId: row.monitorId,
      status: row.status,
      requestedAt: row.requestedAt.toISOString(),
      finishedAt: row.finishedAt?.toISOString() ?? null,
      result: result
        ? {
            startedAt: result.startedAt.toISOString(),
            latencyMs: result.latencyMs,
            outcome: result.outcome,
            failureKind: result.failureKind,
            httpStatus: result.httpStatus,
            redirectCount: result.redirectCount,
          }
        : null,
    };
  }
}
