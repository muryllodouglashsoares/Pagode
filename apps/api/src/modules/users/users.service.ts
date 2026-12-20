import type { PublicUser } from '@pagode/contracts';
import { AppError } from '../../shared/errors';
import { toPublicUser } from '../auth/auth.service';
import type { UsersRepository } from './users.repository';

export class UsersService {
  constructor(private readonly repo: UsersRepository) {}

  async getProfile(userId: string): Promise<PublicUser> {
    const user = await this.repo.findById(userId);
    if (!user || user.disabledAt) throw new AppError('NOT_FOUND', 404);
    return toPublicUser(user);
  }
}
