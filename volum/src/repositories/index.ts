import { LocalAlertRepository } from './AlertRepository';
import { LocalAuditRepository } from './AuditRepository';
import { LocalBagRepository } from './BagRepository';
import { LocalDeviceRepository } from './DeviceRepository';
import { LocalPatientRepository } from './PatientRepository';
import { LocalSettingsRepository } from './SettingsRepository';
import { buildSeed } from './seed';
import type {
  AlertRepository,
  AuditRepository,
  BagRepository,
  DeviceRepository,
  PatientRepository,
  SettingsRepository,
} from './types';

export interface Repositories {
  devices: DeviceRepository;
  patients: PatientRepository;
  bags: BagRepository;
  alerts: AlertRepository;
  audit: AuditRepository;
  settings: SettingsRepository;
}

/**
 * Ponto único de troca para o banco de dados: substitua as implementações Local* por
 * implementações que usem `http` (src/services/api/httpClient.ts) ou o SDK do banco.
 */
function createRepositories(): Repositories {
  const seed = buildSeed();
  return {
    devices: new LocalDeviceRepository(seed.devices),
    patients: new LocalPatientRepository(seed.patients),
    bags: new LocalBagRepository(seed.bags),
    alerts: new LocalAlertRepository(seed.alerts),
    audit: new LocalAuditRepository(),
    settings: new LocalSettingsRepository(),
  };
}

export const repositories: Repositories = createRepositories();
export * from './types';
