import type { BagSlotRecord } from '../types/domain';
import { LocalRepository } from './localRepository';
import { bagKey, type BagRepository } from './types';

export class LocalBagRepository extends LocalRepository<BagSlotRecord> implements BagRepository {
  constructor(seed: BagSlotRecord[]) {
    super(seed, (b) => bagKey(b.deviceId, b.id));
  }

  async findByDevice(deviceId: string): Promise<BagSlotRecord[]> {
    const rows = await this.findAll();
    return rows.filter((b) => b.deviceId === deviceId).sort((a, b) => a.position - b.position);
  }

  async replaceForDevice(deviceId: string, slots: BagSlotRecord[]): Promise<void> {
    for (const [key, row] of Array.from(this.items.entries())) {
      if (row.deviceId === deviceId) this.items.delete(key);
    }
    slots.forEach((s) => this.items.set(this.keyOf(s), JSON.parse(JSON.stringify(s))));
    this.emit();
  }
}
