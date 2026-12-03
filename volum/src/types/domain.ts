/**
 * Entidades de domínio do VOLUM Connect.
 * Chaves estrangeiras (deviceId, patientId, userId) já seguem a modelagem relacional:
 *   Patient.deviceId -> Device.id      Device.patientId -> Patient.id
 *   BagSlotRecord.deviceId -> Device.id
 *   InfusionAlert.deviceId -> Device.id   AuditLog.userId -> UserSession.userId
 */
export type DeviceStatus = 'online' | 'attention' | 'offline';
export type AlertSeverity = 'critical' | 'warning' | 'offline';
export type BagStatus = 'active' | 'queued' | 'low' | 'empty';
export type ValveState = 'open' | 'closed' | 'fault';
export type Role = 'MEDICO' | 'ENFERMEIRO_CHEFE' | 'TECNICO' | 'ADMIN';
export type OperationMode = 'simulation' | 'hardware';
export type ISODate = string;

export interface Device {
  id: string; // VOLUM-001
  bed: string;
  patient: string; // nome exibido (desnormalizado p/ as telas)
  bag: string;
  level: number; // 0-100
  flow: number; // ml/h
  status: DeviceStatus;
  patientId?: string | null;
  rssiDbm?: number;
  batteryPercent?: number;
  temperatureC?: number;
  valve?: ValveState;
}

/** Mesmo formato usado pela BagsScreen. */
export interface BagSlot {
  id: string;
  slotLabel: string;
  isMain: boolean;
  substance: string;
  volumeMl: number;
  level: number;
  durationMinutes: number;
  remainingSeconds: number;
  status: BagStatus;
}

/** Linha persistida (chave composta deviceId + id do slot). */
export interface BagSlotRecord extends BagSlot {
  deviceId: string;
  position: number; // índice do slot no suporte (0 = principal)
}

export interface InfusionPrescription {
  solution: string;
  volumeMl: number;
  durationMinutes: number;
  prescribedBy: string;
  prescribedAt: ISODate;
}

export interface InfusedVolumeRecord {
  id: string;
  at: ISODate;
  substance: string;
  volumeMl: number;
  deviceId: string;
  slotLabel: string;
}

export interface Patient {
  id: string; // PAT-001
  name: string;
  birthDate: string | null; // YYYY-MM-DD
  bed: string | null;
  deviceId: string | null;
  allergies: string;
  clinicalNotes: string;
  prescription: InfusionPrescription | null;
  infusionHistory: InfusedVolumeRecord[];
  admittedAt: ISODate;
  status: 'internado' | 'alta';
}

export type AlertStatus = 'active' | 'acknowledged' | 'resolved';

export interface InfusionAlert {
  id: string;
  key: string; // identifica a condição que gerou o alerta (ex.: bag-low:VOLUM-002:main)
  deviceId: string | null;
  patientName: string | null;
  title: string;
  detail: string;
  severity: AlertSeverity;
  status: AlertStatus;
  createdAt: ISODate;
  acknowledgedAt?: ISODate;
  acknowledgedById?: string;
  acknowledgedByName?: string;
  acknowledgedByRole?: Role;
  acknowledgeNote?: string;
  resolvedAt?: ISODate;
}

export type AuditEntity =
  | 'session'
  | 'device'
  | 'bag'
  | 'patient'
  | 'alert'
  | 'settings'
  | 'command';

export interface AuditLog {
  id: string;
  seq: number;
  at: ISODate;
  userId: string;
  userName: string;
  role: Role | null;
  action: string;
  entity: AuditEntity;
  entityId: string | null;
  deviceId: string | null;
  result: 'success' | 'denied' | 'failed';
  before: unknown;
  after: unknown;
  prevHash: string;
  hash: string;
}

export interface UserSession {
  userId: string;
  name: string;
  email: string;
  matricula: string | null;
  role: Role;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number; // epoch ms
  refreshExpiresAt: number; // epoch ms
  issuedAt: number;
}

export interface SystemSettings {
  id: 'system';
  mode: OperationMode;
  broker: { url: string; useJwtAsPassword: boolean };
  thresholds: { lowLevelPercent: number; lowRemainingMinutes: number };
  calibration: { dropsPerMl: number };
  unit: { hospitalName: string; unitName: string; initials: string };
  security: { inactivityLockMinutes: number };
}
