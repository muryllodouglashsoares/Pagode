import { STATUS_RANGE_MESSAGE } from '@pagode/contracts';
import type {
  CreateMonitorData,
  Monitor,
  MonitorList,
  MonitorStateFilter,
  UpdateMonitorData,
} from '@pagode/contracts';
import type { Monitor as MonitorRow } from '../../generated/prisma/client';
import { AppError } from '../../shared/errors';
import type { Clock } from '../../shared/time/clock';
import { resolveDestination } from './destination-policy';
import type { HostResolver } from './destination-policy';
import type { MonitorsRepository } from './monitors.repository';

const invalid = (field: string, message: string) =>
  new AppError('VALIDATION_ERROR', 422, { fieldErrors: { [field]: message } });
const notFound = () => new AppError('NOT_FOUND', 404);

const toMonitor = (row: MonitorRow): Monitor => ({
  id: row.id,
  name: row.name,
  url: row.url,
  method: row.method,
  intervalSeconds: row.intervalSeconds,
  timeoutMs: row.timeoutMs,
  expectedStatusMin: row.expectedStatusMin,
  expectedStatusMax: row.expectedStatusMax,
  followRedirects: row.followRedirects,
  isPaused: row.isPaused,
  status: row.isPaused ? 'PAUSED' : 'PENDING',
  authorizationConfirmedAt: row.authorizationConfirmedAt.toISOString(),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export class MonitorsService {
  constructor(
    private readonly repo: MonitorsRepository,
    private readonly limit: number,
    private readonly resolver: HostResolver,
    private readonly clock: Clock,
  ) {}

  async list(userId: string, state: MonitorStateFilter): Promise<MonitorList> {
    const [rows, total] = await Promise.all([
      this.repo.list(userId, state === 'all' ? undefined : state === 'paused'),
      this.repo.count(userId),
    ]);
    return { items: rows.map(toMonitor), total, limit: this.limit };
  }

  async get(userId: string, id: string): Promise<Monitor> {
    const row = await this.repo.find(userId, id);
    if (!row) throw notFound();
    return toMonitor(row);
  }

  async create(userId: string, input: CreateMonitorData): Promise<Monitor> {
    await this.assertAllowedDestination(input.url);
    const { authorizationConfirmed: _confirmed, ...fields } = input;
    const row = await this.repo.createWithinQuota(userId, this.limit, {
      ...fields,
      authorizationConfirmedAt: this.clock(),
    });
    if (!row) throw new AppError('MONITOR_LIMIT_REACHED', 409);
    return toMonitor(row);
  }

  async update(userId: string, id: string, input: UpdateMonitorData): Promise<Monitor> {
    const existing = await this.repo.find(userId, id);
    if (!existing) throw notFound(); // antes do DNS: nada é resolvido para quem não é dono
    const { authorizationConfirmed, ...fields } = input;
    const changesUrl = fields.url !== undefined && fields.url !== existing.url;
    if (changesUrl) {
      if (!authorizationConfirmed) {
        throw invalid(
          'authorizationConfirmed',
          'Confirme que você tem autorização para monitorar o novo endereço.',
        );
      }
      await this.assertAllowedDestination(fields.url as string);
    }

    const row = await this.repo.updateLocked(userId, id, (current) => {
      const min = fields.expectedStatusMin ?? current.expectedStatusMin;
      const max = fields.expectedStatusMax ?? current.expectedStatusMax;
      if (min > max) throw invalid('expectedStatusMax', STATUS_RANGE_MESSAGE);
      // A URL pode ter mudado entre a primeira leitura e o bloqueio.
      const urlStillNeedsCheck = fields.url !== undefined && fields.url !== current.url;
      if (urlStillNeedsCheck && !changesUrl)
        throw invalid('url', 'O monitor mudou. Recarregue e tente de novo.');
      return { ...fields, ...(changesUrl ? { authorizationConfirmedAt: this.clock() } : {}) };
    });
    if (!row) throw notFound();
    return toMonitor(row);
  }

  async setPaused(userId: string, id: string, isPaused: boolean): Promise<Monitor> {
    const changed = await this.repo.setPaused(userId, id, isPaused);
    const monitor = await this.get(userId, id); // 404 para inexistente ou de outro usuário
    if (!changed) {
      throw new AppError(isPaused ? 'MONITOR_ALREADY_PAUSED' : 'MONITOR_NOT_PAUSED', 409);
    }
    return monitor;
  }

  async delete(userId: string, id: string): Promise<void> {
    if (!(await this.repo.delete(userId, id))) throw notFound();
  }

  /** Nome que ainda não resolve é aceito: a execução (Fase 3) valida de novo. */
  private async assertAllowedDestination(url: string): Promise<void> {
    const destination = await resolveDestination(url, this.resolver);
    if (destination.ok || destination.reason === 'UNRESOLVED') return;
    throw invalid(
      'url',
      destination.reason === 'PORT'
        ? 'Use a porta 80 ou 443.'
        : 'Este endereço não pode ser monitorado. Use um endereço público.',
    );
  }
}
