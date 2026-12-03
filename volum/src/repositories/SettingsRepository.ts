import type { SystemSettings } from '../types/domain';
import { LocalRepository } from './localRepository';
import type { SettingsRepository } from './types';

export const DEFAULT_SETTINGS: SystemSettings = {
  id: 'system',
  mode: 'simulation',
  broker: { url: 'wss://broker.hospitalcentral.org:8084/mqtt', useJwtAsPassword: true },
  thresholds: { lowLevelPercent: 15, lowRemainingMinutes: 10 },
  calibration: { dropsPerMl: 20 },
  unit: { hospitalName: 'Hospital Central', unitName: 'Unidade principal', initials: 'HC' },
  security: { inactivityLockMinutes: 10 },
};

/** Configurações não contêm dados de paciente nem segredos: podem persistir no navegador. */
export class LocalSettingsRepository implements SettingsRepository {
  private store = new LocalRepository<SystemSettings>([DEFAULT_SETTINGS], (s) => s.id, {
    persistKey: 'volum:settings:v1',
  });

  async get(): Promise<SystemSettings> {
    const found = await this.store.findById('system');
    return found ? { ...DEFAULT_SETTINGS, ...found } : DEFAULT_SETTINGS;
  }

  async save(settings: SystemSettings): Promise<SystemSettings> {
    return this.store.update('system', settings);
  }

  subscribe(listener: (settings: SystemSettings) => void): () => void {
    return this.store.subscribe((items) => {
      if (items[0]) listener(items[0]);
    });
  }
}
