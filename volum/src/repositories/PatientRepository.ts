import type { Patient } from '../types/domain';
import { LocalRepository } from './localRepository';
import type { PatientRepository } from './types';

export class LocalPatientRepository extends LocalRepository<Patient> implements PatientRepository {
  constructor(seed: Patient[]) {
    super(seed, (p) => p.id);
  }

  async findByDevice(deviceId: string): Promise<Patient | null> {
    const found = Array.from(this.items.values()).find((p) => p.deviceId === deviceId && p.status === 'internado');
    return found ? JSON.parse(JSON.stringify(found)) : null;
  }
}
