import { CHECK_PENDING_TTL_SECONDS, CHECK_RUNNING_TTL_SECONDS } from '@pagode/contracts';
import type { Db } from '@pagode/api/db';
import type { CheckExecution, CheckTarget } from '../check/execute-check';

export interface ClaimedRequest {
  id: string;
  monitorId: string;
}

export type MonitorToCheck = CheckTarget & { active: boolean };

/**
 * Acesso do worker ao banco. A posse do monitor foi conferida pela API ao registrar o pedido;
 * o resultado herda o dono através de `monitor_id`.
 */
export class CheckQueue {
  constructor(private readonly db: Db) {}

  /** Pedidos vencidos ou abandonados (ex.: processo morto no meio) viram `FAILED`, sem retry. */
  expireStale(): Promise<number> {
    return this.db.$executeRaw`
      UPDATE "check_requests" SET "status" = 'FAILED', "finished_at" = now()
      WHERE ("status" = 'PENDING'
             AND "requested_at" < now() - make_interval(secs => ${CHECK_PENDING_TTL_SECONDS}))
         OR ("status" = 'RUNNING'
             AND "started_at" < now() - make_interval(secs => ${CHECK_RUNNING_TTL_SECONDS}))`;
  }

  /** `SKIP LOCKED`: dois workers nunca pegam o mesmo pedido. */
  claim(limit: number): Promise<ClaimedRequest[]> {
    return this.db.$queryRaw<ClaimedRequest[]>`
      WITH picked AS (
        SELECT "monitor_id" FROM "check_requests"
        WHERE "status" = 'PENDING'
        ORDER BY "requested_at"
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE "check_requests" r SET "status" = 'RUNNING', "started_at" = now()
      FROM picked WHERE r."monitor_id" = picked."monitor_id"
      RETURNING r."id", r."monitor_id" AS "monitorId"`;
  }

  /** Configuração lida do banco no momento da execução. */
  async loadMonitor(monitorId: string): Promise<MonitorToCheck | null> {
    const row = await this.db.monitor.findUnique({
      where: { id: monitorId },
      include: { user: { select: { disabledAt: true } } },
    });
    if (!row) return null;
    return {
      url: row.url,
      timeoutMs: row.timeoutMs,
      expectedStatusMin: row.expectedStatusMin,
      expectedStatusMax: row.expectedStatusMax,
      followRedirects: row.followRedirects,
      active: !row.isPaused && row.user.disabledAt === null,
    };
  }

  /**
   * Grava o resultado e conclui o pedido na mesma transação. `false` = o pedido já não existe
   * ou não está mais em execução (monitor excluído, prazo vencido): nada é gravado.
   */
  complete(request: ClaimedRequest, execution: CheckExecution): Promise<boolean> {
    return this.db.$transaction(async (tx) => {
      const claimed = await tx.checkRequest.updateMany({
        where: { monitorId: request.monitorId, id: request.id, status: 'RUNNING' },
        data: { status: 'COMPLETED', finishedAt: new Date() },
      });
      if (claimed.count !== 1) return false;
      const result = await tx.checkResult.create({
        data: { monitorId: request.monitorId, ...execution },
      });
      await tx.checkRequest.update({
        where: { monitorId: request.monitorId },
        data: { resultId: result.id },
      });
      return true;
    });
  }

  /** Encerra o pedido sem resultado. */
  async close(request: ClaimedRequest, status: 'CANCELLED' | 'FAILED'): Promise<void> {
    await this.db.checkRequest.updateMany({
      where: { monitorId: request.monitorId, id: request.id, status: 'RUNNING' },
      data: { status, finishedAt: new Date() },
    });
  }
}
