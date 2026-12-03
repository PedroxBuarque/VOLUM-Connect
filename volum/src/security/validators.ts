/**
 * Validação estrita e sanitização de TODA entrada: formulários, configurações e
 * payloads vindos do Arduino/MQTT. Nada chega a estado, repositório ou broker sem passar por aqui.
 */
import {
  PROTOCOL_VERSION,
  SLOT_COUNT,
  type AckMessage,
  type CommandPayload,
  type DeviceStatusMessage,
  type TelemetryMessage,
  type TelemetrySlot,
} from '../services/iot/arduinoProtocol';
import type { OperationMode, SystemSettings } from '../types/domain';

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string };
export type FieldErrors = Record<string, string>;
export type FormValidation<T> = { ok: true; value: T } | { ok: false; errors: FieldErrors };

const ok = <T>(value: T): Validation<T> => ({ ok: true, value });
const fail = (error: string): Validation<never> => ({ ok: false, error });

export const LIMITS = {
  durationMinutes: { min: 1, max: 1440 },
  volumeMl: { min: 10, max: 2000 },
  /** Vazão segura para comandos enviados ao Arduino (volume ÷ tempo). */
  commandFlowMlH: { min: 1, max: 600 },
  /** Sanidade do sensor: acima disso o payload é descartado. */
  telemetryFlowMlH: { min: 0, max: 1200 },
  dropsPerMl: { min: 5, max: 100 },
  lowLevelPercent: { min: 1, max: 50 },
  lowRemainingMinutes: { min: 1, max: 240 },
  inactivityMinutes: { min: 1, max: 60 },
} as const;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Remove caracteres de controle, tags HTML/atributos perigosos e normaliza espaços. */
export function sanitizeText(input: unknown, maxLen = 120): string {
  return String(input ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/<[^>]*>?/g, '')
    .replace(/[<>`]/g, '')
    .replace(/(javascript|data|vbscript)\s*:/gi, '')
    .replace(/\bon\w+\s*=/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function validateText(
  raw: unknown,
  label: string,
  opts: { min?: number; max?: number; required?: boolean } = {}
): Validation<string> {
  const { min = 0, max = 120, required = true } = opts;
  const value = sanitizeText(raw, max);
  if (!value) return required ? fail(`Informe ${label}.`) : ok('');
  if (value.length < min) return fail(`${label} deve ter ao menos ${min} caracteres.`);
  return ok(value);
}

export function validateNumber(
  raw: unknown,
  label: string,
  min: number,
  max: number,
  integer = false
): Validation<number> {
  const n = typeof raw === 'string' ? Number(raw.trim().replace(',', '.')) : raw;
  if (!isNum(n)) return fail(`${label} deve ser um número válido.`);
  if (integer && !Number.isInteger(n)) return fail(`${label} deve ser um número inteiro.`);
  if (n < min || n > max) return fail(`${label} deve estar entre ${min} e ${max}.`);
  return ok(n);
}

// ---------- Autenticação ----------
const EMAIL_RE = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
const MATRICULA_RE = /^[A-Za-z]{2,5}-?\d{3,8}$/;

export function validateIdentifier(raw: unknown): Validation<string> {
  const v = String(raw ?? '').trim();
  if (!v) return fail('Informe o e-mail institucional ou a matrícula.');
  if (v.length > 254) return fail('Identificador muito longo.');
  if (!EMAIL_RE.test(v) && !MATRICULA_RE.test(v)) return fail('Use um e-mail válido ou matrícula (ex.: ENF-10233).');
  return ok(v.toLowerCase());
}

export function validatePassword(raw: unknown): Validation<string> {
  const v = String(raw ?? '');
  if (!v) return fail('Informe a senha.');
  if (v.length < 8) return fail('A senha deve ter ao menos 8 caracteres.');
  if (v.length > 128) return fail('Senha muito longa.');
  return ok(v);
}

// ---------- Cadastros ----------
export function validateDeviceCode(raw: unknown): Validation<string> {
  const v = sanitizeText(raw, 16).toUpperCase();
  return /^VOLUM-\d{3,4}$/.test(v) ? ok(v) : fail('Código inválido. Use o formato VOLUM-001.');
}

export function validateBed(raw: unknown, required = true): Validation<string> {
  return validateText(raw, 'o leito', { max: 30, required });
}

export function validatePersonName(raw: unknown): Validation<string> {
  const r = validateText(raw, 'o nome do paciente', { min: 3, max: 80 });
  if (!r.ok) return r;
  if (/[0-9_@#$%^&*()+=[\]{}|\\/~"]/.test(r.value)) return fail('O nome contém caracteres inválidos.');
  return r;
}

export function validateBirthDate(raw: unknown): Validation<string | null> {
  const v = String(raw ?? '').trim();
  if (!v) return ok(null);
  let y: number, m: number, d: number;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (br) [d, m, y] = [Number(br[1]), Number(br[2]), Number(br[3])];
  else if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else return fail('Data inválida. Use DD/MM/AAAA.');
  const dt = new Date(Date.UTC(y, m - 1, d));
  const valid = dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  if (!valid || y < 1900 || dt.getTime() > Date.now()) return fail('Data de nascimento inválida.');
  return ok(`${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
}

export interface PatientDraft {
  name: string;
  birthDate: string;
  bed: string;
  deviceId: string; // '' = sem dispositivo
  allergies: string;
  clinicalNotes: string;
}

export interface PatientInput {
  name: string;
  birthDate: string | null;
  bed: string | null;
  deviceId: string | null;
  allergies: string;
  clinicalNotes: string;
}

export function validatePatientDraft(d: PatientDraft): FormValidation<PatientInput> {
  const errors: FieldErrors = {};
  const name = validatePersonName(d.name);
  if (!name.ok) errors.name = name.error;
  const birth = validateBirthDate(d.birthDate);
  if (!birth.ok) errors.birthDate = birth.error;
  const linked = Boolean(d.deviceId.trim());
  const bed = validateBed(d.bed, linked);
  if (!bed.ok) errors.bed = bed.error;
  let deviceId: string | null = null;
  if (linked) {
    const code = validateDeviceCode(d.deviceId);
    if (!code.ok) errors.deviceId = code.error;
    else deviceId = code.value;
  }
  const allergies = validateText(d.allergies, 'as alergias', { max: 300, required: false });
  if (!allergies.ok) errors.allergies = allergies.error;
  const notes = validateText(d.clinicalNotes, 'as observações', { max: 600, required: false });
  if (!notes.ok) errors.clinicalNotes = notes.error;
  if (Object.keys(errors).length || !name.ok || !birth.ok || !bed.ok || !allergies.ok || !notes.ok) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: {
      name: name.value,
      birthDate: birth.value,
      bed: bed.value || null,
      deviceId,
      allergies: allergies.value,
      clinicalNotes: notes.value,
    },
  };
}

export interface PrescriptionDraft {
  solution: string;
  volumeMl: string;
  durationMinutes: string;
}

export function validatePrescriptionDraft(
  d: PrescriptionDraft
): FormValidation<{ solution: string; volumeMl: number; durationMinutes: number }> {
  const errors: FieldErrors = {};
  const solution = validateText(d.solution, 'a solução', { min: 3, max: 80 });
  if (!solution.ok) errors.solution = solution.error;
  const vol = validateNumber(d.volumeMl, 'O volume', LIMITS.volumeMl.min, LIMITS.volumeMl.max, true);
  if (!vol.ok) errors.volumeMl = vol.error;
  const dur = validateNumber(d.durationMinutes, 'A duração', LIMITS.durationMinutes.min, LIMITS.durationMinutes.max, true);
  if (!dur.ok) errors.durationMinutes = dur.error;
  if (solution.ok && vol.ok && dur.ok) {
    const flow = validateFlow(vol.value, dur.value);
    if (!flow.ok) errors.durationMinutes = flow.error;
    else return { ok: true, value: { solution: solution.value, volumeMl: vol.value, durationMinutes: dur.value } };
  }
  return { ok: false, errors };
}

/** Vazão em ml/h resultante de volume ÷ tempo, dentro da faixa segura. */
export function validateFlow(volumeMl: number, durationMinutes: number): Validation<number> {
  const flow = volumeMl / Math.max(1 / 60, durationMinutes / 60);
  const { min, max } = LIMITS.commandFlowMlH;
  if (flow < min || flow > max) {
    return fail(`Vazão de ${Math.round(flow)} ml/h fora da faixa segura (${min}–${max} ml/h).`);
  }
  return ok(Math.round(flow * 10) / 10);
}

// ---------- Comandos ----------
export function validateCommandPayload(p: CommandPayload): Validation<CommandPayload> {
  const slot = (n: number) => Number.isInteger(n) && n >= 0 && n < SLOT_COUNT;
  switch (p.type) {
    case 'START_INFUSION':
    case 'PAUSE_INFUSION':
      return ok(p);
    case 'SET_DURATION': {
      const d = validateNumber(p.minutes, 'O tempo de descida', LIMITS.durationMinutes.min, LIMITS.durationMinutes.max, true);
      if (!slot(p.slot)) return fail('Slot inválido.');
      return d.ok ? ok(p) : d;
    }
    case 'ACTIVATE_SLOT':
    case 'TARE_CALIBRATE':
      return slot(p.slot) ? ok(p) : fail('Slot inválido.');
    case 'SET_ALERT_THRESHOLD': {
      const a = validateNumber(p.levelPercent, 'O limiar de nível', LIMITS.lowLevelPercent.min, LIMITS.lowLevelPercent.max, true);
      if (!a.ok) return a;
      const b = validateNumber(p.remainingMinutes, 'O tempo restante', LIMITS.lowRemainingMinutes.min, LIMITS.lowRemainingMinutes.max, true);
      return b.ok ? ok(p) : b;
    }
    case 'SET_DROP_FACTOR': {
      const d = validateNumber(p.dropsPerMl, 'O fator de gotas', LIMITS.dropsPerMl.min, LIMITS.dropsPerMl.max);
      return d.ok ? ok(p) : d;
    }
    default:
      return fail('Comando desconhecido.');
  }
}

// ---------- Payloads vindos do Arduino ----------
export function safeJsonParse(text: string, maxBytes = 16384): Validation<unknown> {
  if (typeof text !== 'string' || text.length === 0) return fail('Payload vazio.');
  if (text.length > maxBytes) return fail('Payload excede o tamanho máximo.');
  try {
    return ok(JSON.parse(text));
  } catch {
    return fail('JSON malformado.');
  }
}

const DEVICE_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;

export function validateTelemetry(raw: unknown): Validation<TelemetryMessage> {
  if (!isRecord(raw)) return fail('Telemetria inválida.');
  if (raw.v !== PROTOCOL_VERSION) return fail('Versão de protocolo não suportada.');
  if (typeof raw.deviceId !== 'string' || !DEVICE_ID_RE.test(raw.deviceId)) return fail('deviceId inválido.');
  if (!isNum(raw.ts) || raw.ts <= 0) return fail('Timestamp inválido.');
  if (!Array.isArray(raw.slots) || raw.slots.length < 1 || raw.slots.length > SLOT_COUNT) {
    return fail('Lista de slots inválida.');
  }
  const seen = new Set<number>();
  const slots: TelemetrySlot[] = [];
  for (const s of raw.slots as unknown[]) {
    if (!isRecord(s)) return fail('Slot inválido.');
    const { slot, levelPercent, weightG } = s;
    if (!isNum(slot) || !Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT || seen.has(slot)) {
      return fail('Índice de slot inválido ou duplicado.');
    }
    if (!isNum(levelPercent) || levelPercent < 0 || levelPercent > 100) return fail('Nível fora de 0–100%.');
    if (!isNum(weightG) || weightG < 0 || weightG > 10000) return fail('Peso inválido.');
    seen.add(slot);
    slots.push({ slot, levelPercent: Math.round(levelPercent * 100) / 100, weightG: Math.round(weightG * 10) / 10 });
  }
  const active = raw.activeSlot;
  if (active !== null && !(isNum(active) && Number.isInteger(active) && active >= 0 && active < SLOT_COUNT)) {
    return fail('Slot ativo inválido.');
  }
  const { min: fMin, max: fMax } = LIMITS.telemetryFlowMlH;
  if (!isNum(raw.flowMlH) || raw.flowMlH < fMin || raw.flowMlH > fMax) return fail('Vazão fora da faixa segura.');
  if (raw.valve !== 'open' && raw.valve !== 'closed' && raw.valve !== 'fault') return fail('Estado de válvula inválido.');
  if (!isNum(raw.rssiDbm) || raw.rssiDbm < -127 || raw.rssiDbm > 0) return fail('RSSI inválido.');
  if (!isNum(raw.temperatureC) || raw.temperatureC < -20 || raw.temperatureC > 80) return fail('Temperatura inválida.');
  if (!isNum(raw.batteryPercent) || raw.batteryPercent < 0 || raw.batteryPercent > 100) return fail('Bateria inválida.');
  return ok({
    v: PROTOCOL_VERSION,
    deviceId: raw.deviceId,
    ts: raw.ts,
    slots: slots.sort((a, b) => a.slot - b.slot),
    activeSlot: active === null ? null : (active as number),
    flowMlH: Math.round(raw.flowMlH * 10) / 10,
    valve: raw.valve,
    rssiDbm: Math.round(raw.rssiDbm),
    temperatureC: Math.round(raw.temperatureC * 10) / 10,
    batteryPercent: Math.round(raw.batteryPercent),
  });
}

export function validateAck(raw: unknown): Validation<AckMessage> {
  if (!isRecord(raw)) return fail('ACK inválido.');
  if (raw.v !== PROTOCOL_VERSION) return fail('Versão de protocolo não suportada.');
  if (typeof raw.id !== 'string' || raw.id.length < 4 || raw.id.length > 64 || !/^[\w-]+$/.test(raw.id)) {
    return fail('ID de ACK inválido.');
  }
  if (typeof raw.deviceId !== 'string' || !DEVICE_ID_RE.test(raw.deviceId)) return fail('deviceId inválido.');
  if (raw.status !== 'ok' && raw.status !== 'rejected' && raw.status !== 'error') return fail('Status de ACK inválido.');
  return ok({
    v: PROTOCOL_VERSION,
    id: raw.id,
    deviceId: raw.deviceId,
    status: raw.status,
    reason: typeof raw.reason === 'string' ? sanitizeText(raw.reason, 120) : undefined,
    ts: isNum(raw.ts) ? raw.ts : Date.now(),
  });
}

export function validateDeviceStatus(raw: unknown): Validation<DeviceStatusMessage> {
  if (!isRecord(raw) || typeof raw.online !== 'boolean') return fail('Status inválido.');
  return ok({ online: raw.online });
}

// ---------- Configurações ----------
const BROKER_RE = /^(wss?):\/\/((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?|\[[0-9a-f:]+\])(?::(\d{1,5}))?(\/[\w\-./%]*)?$/i;

export function validateBrokerUrl(raw: unknown): Validation<string> {
  const v = String(raw ?? '').trim();
  const m = BROKER_RE.exec(v);
  if (!m) return fail('URL inválida. Use o formato wss://broker.exemplo.com:8084/mqtt');
  const [, scheme, host, port] = m;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(host);
  if (scheme.toLowerCase() === 'ws' && !local) return fail('Conexão sem TLS (ws://) só é aceita para localhost. Use wss://.');
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) return fail('Porta inválida (1–65535).');
  return ok(v);
}

export interface SettingsDraft {
  mode: OperationMode;
  brokerUrl: string;
  useJwtAsPassword: boolean;
  lowLevelPercent: string;
  lowRemainingMinutes: string;
  dropsPerMl: string;
  hospitalName: string;
  unitName: string;
  initials: string;
  inactivityLockMinutes: string;
}

export function validateSettingsDraft(d: SettingsDraft): FormValidation<SystemSettings> {
  const errors: FieldErrors = {};
  const url = validateBrokerUrl(d.brokerUrl);
  if (!url.ok) errors.brokerUrl = url.error;
  const level = validateNumber(d.lowLevelPercent, 'O nível mínimo', LIMITS.lowLevelPercent.min, LIMITS.lowLevelPercent.max, true);
  if (!level.ok) errors.lowLevelPercent = level.error;
  const mins = validateNumber(d.lowRemainingMinutes, 'O tempo restante', LIMITS.lowRemainingMinutes.min, LIMITS.lowRemainingMinutes.max, true);
  if (!mins.ok) errors.lowRemainingMinutes = mins.error;
  const drops = validateNumber(d.dropsPerMl, 'O fator de gotas', LIMITS.dropsPerMl.min, LIMITS.dropsPerMl.max);
  if (!drops.ok) errors.dropsPerMl = drops.error;
  const hospital = validateText(d.hospitalName, 'o nome do hospital', { min: 3, max: 60 });
  if (!hospital.ok) errors.hospitalName = hospital.error;
  const unit = validateText(d.unitName, 'o nome da unidade', { min: 2, max: 60 });
  if (!unit.ok) errors.unitName = unit.error;
  const initials = sanitizeText(d.initials, 3).toUpperCase();
  if (!/^[A-ZÀ-Ý]{1,3}$/.test(initials)) errors.initials = 'Use de 1 a 3 letras.';
  const lock = validateNumber(d.inactivityLockMinutes, 'O tempo de inatividade', LIMITS.inactivityMinutes.min, LIMITS.inactivityMinutes.max, true);
  if (!lock.ok) errors.inactivityLockMinutes = lock.error;

  if (!url.ok || !level.ok || !mins.ok || !drops.ok || !hospital.ok || !unit.ok || !lock.ok || errors.initials) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: {
      id: 'system',
      mode: d.mode === 'hardware' ? 'hardware' : 'simulation',
      broker: { url: url.value, useJwtAsPassword: d.useJwtAsPassword },
      thresholds: { lowLevelPercent: level.value, lowRemainingMinutes: mins.value },
      calibration: { dropsPerMl: drops.value },
      unit: { hospitalName: hospital.value, unitName: unit.value, initials },
      security: { inactivityLockMinutes: lock.value },
    },
  };
}
