import type { Device } from '../types/domain';
import { LocalRepository } from './localRepository';
import type { DeviceRepository } from './types';

export class LocalDeviceRepository extends LocalRepository<Device> implements DeviceRepository {
  constructor(seed: Device[]) {
    super(seed, (d) => d.id);
  }
}
