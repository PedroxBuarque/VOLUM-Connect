import type { AuditLog } from '../types/domain';
import { LocalRepository } from './localRepository';
import { ImmutableError, type AuditRepository } from './types';

/** Append-only: update/delete sempre falham. No banco real, revogue UPDATE/DELETE para o usuário da aplicação. */
export class LocalAuditRepository extends LocalRepository<AuditLog> implements AuditRepository {
  constructor() {
    super([], (l) => l.id);
  }

  async update(): Promise<AuditLog> {
    throw new ImmutableError();
  }

  async delete(): Promise<void> {
    throw new ImmutableError();
  }
}
