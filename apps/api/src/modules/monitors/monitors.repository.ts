import type { Db } from '../../shared/db/client';
import type { Prisma } from '../../generated/prisma/client';

export type MonitorFields = Omit<
  Prisma.MonitorUncheckedCreateInput,
  'id' | 'userId' | 'createdAt' | 'updatedAt'
>;

/**
 * TODO método exige o `userId` da sessão e filtra por ele (data-model.md §5).
 * Não existe consulta de monitor apenas por `id`.
 */
export class MonitorsRepository {
  constructor(private readonly db: Db) {}

  list(userId: string, isPaused?: boolean) {
    return this.db.monitor.findMany({
      where: { userId, ...(isPaused === undefined ? {} : { isPaused }) },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
  }

  count(userId: string) {
    return this.db.monitor.count({ where: { userId } });
  }

  find(userId: string, id: string) {
    return this.db.monitor.findFirst({ where: { id, userId } });
  }

  /**
   * Cria respeitando a cota. O bloqueio da linha do usuário serializa criações
   * simultâneas; `null` = cota atingida.
   */
  createWithinQuota(userId: string, limit: number, data: MonitorFields) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId}::uuid FOR UPDATE`;
      if ((await tx.monitor.count({ where: { userId } })) >= limit) return null;
      return tx.monitor.create({ data: { ...data, userId } });
    });
  }

  /** Lê e grava com a linha bloqueada, para que a validação cruzada não sofra corrida. */
  updateLocked(
    userId: string,
    id: string,
    build: (current: {
      expectedStatusMin: number;
      expectedStatusMax: number;
      url: string;
    }) => Partial<MonitorFields>,
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "monitors" WHERE "id" = ${id}::uuid AND "user_id" = ${userId}::uuid FOR UPDATE`;
      const current = await tx.monitor.findFirst({ where: { id, userId } });
      if (!current) return null;
      return tx.monitor.update({ where: { id, userId }, data: build(current) });
    });
  }

  /** Transição atômica: só altera se o estado atual for o oposto. Devolve se mudou. */
  async setPaused(userId: string, id: string, isPaused: boolean): Promise<boolean> {
    const result = await this.db.monitor.updateMany({
      where: { id, userId, isPaused: !isPaused },
      data: { isPaused },
    });
    return result.count === 1;
  }

  async delete(userId: string, id: string): Promise<boolean> {
    const result = await this.db.monitor.deleteMany({ where: { id, userId } });
    return result.count === 1;
  }
}
