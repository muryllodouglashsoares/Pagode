import { CHECK_PENDING_TTL_SECONDS, CHECK_RUNNING_TTL_SECONDS } from '@pagode/contracts';
import type { Db } from '../../shared/db/client';

/** Como nos monitores, todo método exige o `userId` da sessão (data-model.md §5). */
export class ChecksRepository {
  constructor(private readonly db: Db) {}

  /**
   * Registra o pedido numa única instrução: só para monitor do próprio usuário, ativo e sem
   * verificação em andamento. Devolve `null` se alguma dessas condições falhar.
   */
  async enqueue(userId: string, monitorId: string): Promise<string | null> {
    const rows = await this.db.$queryRaw<{ id: string }[]>`
      INSERT INTO "check_requests" AS r ("monitor_id")
      SELECT "id" FROM "monitors"
      WHERE "id" = ${monitorId}::uuid AND "user_id" = ${userId}::uuid AND NOT "is_paused"
      ON CONFLICT ("monitor_id") DO UPDATE
      SET "id" = gen_random_uuid(), "status" = 'PENDING', "requested_at" = now(),
          "started_at" = NULL, "finished_at" = NULL, "result_id" = NULL
      WHERE r."status" NOT IN ('PENDING', 'RUNNING')
        OR (r."status" = 'PENDING'
            AND r."requested_at" < now() - make_interval(secs => ${CHECK_PENDING_TTL_SECONDS}))
        OR (r."status" = 'RUNNING'
            AND r."started_at" < now() - make_interval(secs => ${CHECK_RUNNING_TTL_SECONDS}))
      RETURNING "id"`;
    return rows[0]?.id ?? null;
  }

  findMonitor(userId: string, monitorId: string) {
    return this.db.monitor.findFirst({
      where: { id: monitorId, userId },
      select: { isPaused: true },
    });
  }

  find(userId: string, monitorId: string, id: string) {
    return this.db.checkRequest.findFirst({
      where: { id, monitorId, monitor: { userId } },
      include: { result: true },
    });
  }
}
