import type {
  AlertStatus,
  AuditLog,
  BagSlotRecord,
  Device,
  InfusionAlert,
  Patient,
  SystemSettings,
} from '../types/domain';

/**
 * Contrato único de acesso a dados. As telas e o store só conhecem estas interfaces:
 * para ligar o banco (PostgreSQL / Supabase / Prisma / Firebase) basta criar uma
 * implementação que chame a API e trocá-la em repositories/index.ts.
 */
export interface Repository<T> {
  findAll(): Promise<T[]>;
  findById(id: string): Promise<T | null>;
  create(entity: T): Promise<T>;
  update(id: string, patch: Partial<T>): Promise<T>;
  delete(id: string): Promise<void>;
  /** Notifica mudanças (adaptador local reativo; no banco real pode ser realtime/polling). */
  subscribe(listener: (items: T[]) => void): () => void;
}

export class NotFoundError extends Error {
  constructor(id: string) {
    super(`Registro não encontrado: ${id}`);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends Error {
  constructor(id: string) {
    super(`Já existe um registro com o identificador ${id}.`);
    this.name = 'ConflictError';
  }
}

export class ImmutableError extends Error {
  constructor() {
    super('A trilha de auditoria é imutável: atualização e exclusão não são permitidas.');
    this.name = 'ImmutableError';
  }
}

export type DeviceRepository = Repository<Device>;

export interface PatientRepository extends Repository<Patient> {
  findByDevice(deviceId: string): Promise<Patient | null>;
}

/** Chave composta: `${deviceId}::${slotId}` (use bagKey). */
export interface BagRepository extends Repository<BagSlotRecord> {
  findByDevice(deviceId: string): Promise<BagSlotRecord[]>;
  replaceForDevice(deviceId: string, slots: BagSlotRecord[]): Promise<void>;
}

export interface AlertRepository extends Repository<InfusionAlert> {
  findByStatus(status: AlertStatus): Promise<InfusionAlert[]>;
}

/** Somente leitura + append. */
export type AuditRepository = Repository<AuditLog>;

export interface SettingsRepository {
  get(): Promise<SystemSettings>;
  save(settings: SystemSettings): Promise<SystemSettings>;
  subscribe(listener: (settings: SystemSettings) => void): () => void;
}

export const bagKey = (deviceId: string, slotId: string) => `${deviceId}::${slotId}`;
