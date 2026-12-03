/**
 * Contratos do protocolo VOLUM (Arduino <-> App) sobre MQTT.
 *
 *   volum/devices/{deviceId}/telemetry   Arduino -> App   (QoS 0, a cada ~1 s)
 *   volum/devices/{deviceId}/command     App -> Arduino   (QoS 1)
 *   volum/devices/{deviceId}/ack         Arduino -> App   (QoS 1)
 *   volum/devices/{deviceId}/status      Arduino -> App   (retained; também é o Last Will do Arduino)
 *   volum/central/status                 App -> broker    (retained; Last Will da central)
 */
export const PROTOCOL_VERSION = 1 as const;
export const TOPIC_ROOT = 'volum';
export const SLOT_COUNT = 6; // 1 bolsa principal + até 5 menores

export const topics = {
  telemetry: (deviceId: string) => `${TOPIC_ROOT}/devices/${deviceId}/telemetry`,
  command: (deviceId: string) => `${TOPIC_ROOT}/devices/${deviceId}/command`,
  ack: (deviceId: string) => `${TOPIC_ROOT}/devices/${deviceId}/ack`,
  status: (deviceId: string) => `${TOPIC_ROOT}/devices/${deviceId}/status`,
  allTelemetry: `${TOPIC_ROOT}/devices/+/telemetry`,
  allAck: `${TOPIC_ROOT}/devices/+/ack`,
  allStatus: `${TOPIC_ROOT}/devices/+/status`,
  centralStatus: `${TOPIC_ROOT}/central/status`,
} as const;

export type DeviceChannel = 'telemetry' | 'command' | 'ack' | 'status';

const TOPIC_RE = /^volum\/devices\/([A-Za-z0-9_-]{1,32})\/(telemetry|command|ack|status)$/;

export function parseDeviceTopic(topic: string): { deviceId: string; channel: DeviceChannel } | null {
  const m = TOPIC_RE.exec(topic);
  return m ? { deviceId: m[1], channel: m[2] as DeviceChannel } : null;
}

// ---------- Telemetria (Arduino -> App) ----------
export interface TelemetrySlot {
  slot: number; // 0..5
  levelPercent: number; // 0..100
  weightG: number; // célula de carga
}

export interface TelemetryMessage {
  v: typeof PROTOCOL_VERSION;
  deviceId: string;
  ts: number; // epoch ms
  slots: TelemetrySlot[];
  activeSlot: number | null;
  flowMlH: number;
  valve: 'open' | 'closed' | 'fault';
  rssiDbm: number;
  temperatureC: number;
  batteryPercent: number;
}

export interface DeviceStatusMessage {
  online: boolean;
}

// ---------- Comandos (App -> Arduino) ----------
export type CommandPayload =
  | { type: 'START_INFUSION' }
  | { type: 'PAUSE_INFUSION' }
  | { type: 'SET_DURATION'; slot: number; minutes: number }
  | { type: 'ACTIVATE_SLOT'; slot: number }
  | { type: 'TARE_CALIBRATE'; slot: number }
  | { type: 'SET_ALERT_THRESHOLD'; levelPercent: number; remainingMinutes: number }
  | { type: 'SET_DROP_FACTOR'; dropsPerMl: number };

export type CommandType = CommandPayload['type'];

export type CommandMessage = CommandPayload & {
  v: typeof PROTOCOL_VERSION;
  id: string; // idempotency key / correlationId
  ts: string; // ISO
  by: string; // userId
  deviceId: string;
};

export interface AckMessage {
  v: typeof PROTOCOL_VERSION;
  id: string; // id do comando confirmado
  deviceId: string;
  status: 'ok' | 'rejected' | 'error';
  reason?: string;
  ts: number;
}

/** Comandos de risco: exigem confirmação explícita do operador. */
export const CRITICAL_COMMANDS: ReadonlySet<CommandType> = new Set<CommandType>([
  'SET_DURATION',
  'TARE_CALIBRATE',
  'SET_DROP_FACTOR',
]);

export function isCriticalCommand(payload: CommandPayload): boolean {
  return CRITICAL_COMMANDS.has(payload.type);
}

export function describeCommand(deviceId: string, p: CommandPayload): string {
  switch (p.type) {
    case 'START_INFUSION':
      return `Iniciar infusão em ${deviceId}`;
    case 'PAUSE_INFUSION':
      return `Pausar infusão em ${deviceId}`;
    case 'SET_DURATION':
      return `Alterar o tempo de descida do slot ${p.slot} de ${deviceId} para ${p.minutes} min`;
    case 'ACTIVATE_SLOT':
      return `Liberar o slot ${p.slot} de ${deviceId} para descida`;
    case 'TARE_CALIBRATE':
      return `Tarar/calibrar a célula de carga do slot ${p.slot} de ${deviceId}`;
    case 'SET_ALERT_THRESHOLD':
      return `Definir limiares de alerta em ${deviceId}: ${p.levelPercent}% / ${p.remainingMinutes} min`;
    case 'SET_DROP_FACTOR':
      return `Definir fator de gotas de ${deviceId} para ${p.dropsPerMl} gotas/ml`;
  }
}

export function encodeCommand(msg: CommandMessage): string {
  return JSON.stringify(msg);
}
