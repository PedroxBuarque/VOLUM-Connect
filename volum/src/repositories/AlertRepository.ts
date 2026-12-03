import type { AlertStatus, InfusionAlert } from '../types/domain';
import { LocalRepository } from './localRepository';
import type { AlertRepository } from './types';

export class LocalAlertRepository extends LocalRepository<InfusionAlert> implements AlertRepository {
  constructor(seed: InfusionAlert[]) {
    super(seed, (a) => a.id);
  }

  async findByStatus(status: AlertStatus): Promise<InfusionAlert[]> {
    const all = await this.findAll();
    return all.filter((a) => a.status === status);
  }
}
