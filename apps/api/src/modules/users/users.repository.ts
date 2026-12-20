import type { Db } from '../../shared/db/client';

export class UsersRepository {
  constructor(private readonly db: Db) {}

  /** Não há "buscar por id" sem contexto: o id vem sempre do token do próprio usuário. */
  findById(userId: string) {
    return this.db.user.findUnique({ where: { id: userId } });
  }
}
