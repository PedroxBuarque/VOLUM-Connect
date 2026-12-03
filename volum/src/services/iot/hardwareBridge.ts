/**
 * Adaptador híbrido: a UI fala SEMPRE com o hardwareBridge. Por baixo, ele usa
 *   - SimulatorBackend : simulador local em tempo real (Modo Simulação), ou
 *   - MqttBackend      : broker MQTT real com os Arduinos (Modo Hardware).
 * A troca é feita por configure({ mode }) sem alterar nenhuma tela.
 */
import type { BagSlot, OperationMode } from '../../types/domain';
import { randomHex } from '../../security/hash';
import { safeJsonParse, validateAck, validateDeviceStatus, validateTelemetry } from '../../security/validators';
import {
  PROTOCOL_VERSION,
  SLOT_COUNT,
  encodeCommand,
  parseDeviceTopic,
  topics,
  type AckMessage,
  type CommandMessage,
  type TelemetryMessage,
} from './arduinoProtocol';
import { VolumMqttClient, type MqttStatus, type MqttStatusInfo } from './mqttClient';

export type BridgeStatus =
  | 'idle'
  | 'simulating'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'error';

export interface ConnectionState {
  mode: OperationMode;
  status: BridgeStatus;
  attempt: number;
  detail: string | null;
}

export interface BridgeConfig {
  mode: OperationMode;
  brokerUrl: string;
  getCredentials?: () => { username?: string; password?: string };
}

export interface PresenceEvent {
  deviceId: string;
  online: boolean;
  reason: 'status' | 'heartbeat' | 'telemetry' | 'broker';
}

interface Hooks {
  telemetry(t: TelemetryMessage): void;
  presence(e: PresenceEvent): void;
  connection(patch: Partial<ConnectionState>): void;
}

interface Backend {
  start(): void;
  stop(): void;
  send(msg: CommandMessage): Promise<AckMessage>;
  sync(deviceId: string, slots: BagSlot[], online: boolean): void;
}

const ACK_TIMEOUT_MS = 5000;
const HEARTBEAT_TIMEOUT_MS = 15_000;

// ======================= Simulador =======================
interface SimSlot {
  remainingSeconds: number;
  durationMinutes: number;
  volumeMl: number;
}

interface SimDevice {
  id: string;
  online: boolean;
  slots: SimSlot[];
  activeSlot: number | null;
  rssiDbm: number;
  temperatureC: number;
  batteryPercent: number;
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

class SimulatorBackend implements Backend {
  private devices = new Map<string, SimDevice>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = true;

  constructor(private readonly hooks: Hooks) {}

  start() {
    this.hooks.connection({ status: 'simulating', attempt: 0, detail: 'Dados simulados localmente' });
    this.timer = setInterval(() => this.tick(), 1000);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  sync(deviceId: string, slots: BagSlot[], online: boolean) {
    const prev = this.devices.get(deviceId);
    const active = slots.findIndex((s) => s.status === 'active' || s.status === 'low');
    this.devices.set(deviceId, {
      id: deviceId,
      online,
      slots: slots.slice(0, SLOT_COUNT).map((s) => ({
        remainingSeconds: Math.max(0, s.remainingSeconds),
        durationMinutes: Math.max(1, s.durationMinutes),
        volumeMl: s.volumeMl,
      })),
      activeSlot: active >= 0 ? active : null,
      rssiDbm: prev?.rssiDbm ?? -52 - Math.round(Math.random() * 18),
      temperatureC: prev?.temperatureC ?? 24,
      batteryPercent: prev?.batteryPercent ?? 60 + Math.round(Math.random() * 35),
    });
  }

  private level(s: SimSlot): number {
    const total = s.durationMinutes * 60;
    return total > 0 ? clamp((s.remainingSeconds / total) * 100, 0, 100) : 0;
  }

  private build(d: SimDevice): TelemetryMessage {
    const active = d.activeSlot !== null ? d.slots[d.activeSlot] : undefined;
    const flowing = this.running && active !== undefined && active.remainingSeconds > 0;
    const flowMlH = flowing && active ? active.volumeMl / (active.durationMinutes / 60) : 0;
    d.rssiDbm = clamp(d.rssiDbm + Math.round(Math.random() * 2 - 1), -90, -35);
    d.temperatureC = clamp(24 + (Math.random() - 0.5) * 0.6, 20, 30);
    d.batteryPercent = clamp(d.batteryPercent - 0.002, 5, 100);
    return {
      v: PROTOCOL_VERSION,
      deviceId: d.id,
      ts: Date.now(),
      slots: d.slots.map((s, i) => {
        const level = this.level(s);
        return {
          slot: i,
          levelPercent: Math.round(level * 1000) / 1000, // precisão p/ o cronômetro avançar a cada segundo
          weightG: Math.round(s.volumeMl * (level / 100) * 1.005 * 10) / 10,
        };
      }),
      activeSlot: d.activeSlot,
      flowMlH: Math.round(flowMlH * 10) / 10,
      valve: flowing ? 'open' : 'closed',
      rssiDbm: d.rssiDbm,
      temperatureC: Math.round(d.temperatureC * 10) / 10,
      batteryPercent: Math.round(d.batteryPercent),
    };
  }

  private tick() {
    this.devices.forEach((d) => {
      if (!d.online) return;
      if (this.running && d.activeSlot !== null) {
        const s = d.slots[d.activeSlot];
        if (s && s.remainingSeconds > 0) s.remainingSeconds -= 1;
      }
      this.hooks.telemetry(this.build(d));
    });
  }

  send(msg: CommandMessage): Promise<AckMessage> {
    return new Promise((resolve) => {
      setTimeout(() => {
        const reply = (status: AckMessage['status'], reason?: string) =>
          resolve({ v: PROTOCOL_VERSION, id: msg.id, deviceId: msg.deviceId, status, reason, ts: Date.now() });
        const d = this.devices.get(msg.deviceId);
        if (!d || !d.online) return reply('error', 'Dispositivo offline.');
        switch (msg.type) {
          case 'START_INFUSION':
            this.running = true;
            return reply('ok');
          case 'PAUSE_INFUSION':
            this.running = false;
            return reply('ok');
          case 'ACTIVATE_SLOT':
            if (!d.slots[msg.slot]) return reply('rejected', 'SLOT_INVALIDO');
            d.activeSlot = msg.slot;
            return reply('ok');
          case 'SET_DURATION': {
            const s = d.slots[msg.slot];
            if (!s) return reply('rejected', 'SLOT_INVALIDO');
            const level = this.level(s) / 100;
            s.durationMinutes = msg.minutes;
            s.remainingSeconds = Math.round(level * msg.minutes * 60);
            return reply('ok');
          }
          case 'TARE_CALIBRATE':
            return d.slots[msg.slot] ? reply('ok') : reply('rejected', 'SLOT_INVALIDO');
          case 'SET_ALERT_THRESHOLD':
          case 'SET_DROP_FACTOR':
            return reply('ok');
        }
      }, 120);
    });
  }
}

// ======================= MQTT real =======================
interface Pending {
  resolve: (ack: AckMessage) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  deviceId: string;
}

class MqttBackend implements Backend {
  private readonly client: VolumMqttClient;
  private readonly pending = new Map<string, Pending>();
  private readonly lastSeen = new Map<string, number>();
  private readonly online = new Set<string>();
  private heartbeat: ReturnType<typeof setInterval> | null = null;

  constructor(cfg: BridgeConfig, private readonly hooks: Hooks) {
    this.client = new VolumMqttClient({
      url: cfg.brokerUrl,
      clientId: `volum-central-${randomHex(4)}`,
      getCredentials: cfg.getCredentials,
      will: { topic: topics.centralStatus, payload: JSON.stringify({ online: false }), retain: true },
    });
    this.client.subscribe([topics.allTelemetry, topics.allAck, topics.allStatus]);
    this.client.onStatus((s, info) => this.onClientStatus(s, info));
    this.client.onConnect(() => {
      void this.client.publish(topics.centralStatus, JSON.stringify({ online: true }), { retain: true }).catch(() => undefined);
    });
    this.client.onMessage((topic, payload) => this.handle(topic, payload));
  }

  start() {
    this.client.start();
    this.heartbeat = setInterval(() => this.checkHeartbeat(), 5000);
  }

  stop() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.pending.forEach((p) => {
      clearTimeout(p.timer);
      p.reject(new Error('Conexão encerrada.'));
    });
    this.pending.clear();
    this.client.stop();
  }

  sync() {
    /* No hardware real o estado vem da telemetria; não há nada a sincronizar. */
  }

  private onClientStatus(status: MqttStatus, info: MqttStatusInfo) {
    const map: Record<MqttStatus, BridgeStatus> = {
      idle: 'idle',
      connecting: 'connecting',
      connected: 'connected',
      reconnecting: 'reconnecting',
      disconnected: 'disconnected',
      error: 'error',
    };
    const detail =
      status === 'reconnecting'
        ? `Nova tentativa em ${Math.ceil((info.nextRetryMs ?? 0) / 1000)} s${info.error ? ` — ${info.error}` : ''}`
        : status === 'connected'
        ? null
        : info.error ?? null;
    this.hooks.connection({ status: map[status], attempt: info.attempt, detail });
    if (status !== 'connected') this.markAllOffline('broker');
  }

  private markAllOffline(reason: PresenceEvent['reason']) {
    this.online.forEach((id) => this.hooks.presence({ deviceId: id, online: false, reason }));
    this.online.clear();
  }

  private setPresence(deviceId: string, online: boolean, reason: PresenceEvent['reason']) {
    const was = this.online.has(deviceId);
    if (online) this.online.add(deviceId);
    else this.online.delete(deviceId);
    if (was !== online) this.hooks.presence({ deviceId, online, reason });
  }

  private checkHeartbeat() {
    const now = Date.now();
    Array.from(this.online).forEach((id) => {
      if (now - (this.lastSeen.get(id) ?? 0) > HEARTBEAT_TIMEOUT_MS) this.setPresence(id, false, 'heartbeat');
    });
  }

  private handle(topic: string, payload: string) {
    const parsed = parseDeviceTopic(topic);
    if (!parsed) return;
    const json = safeJsonParse(payload);
    if (!json.ok) return; // descarta payload malformado/gigante
    const { deviceId, channel } = parsed;

    if (channel === 'telemetry') {
      const t = validateTelemetry(json.value);
      if (!t.ok || t.value.deviceId !== deviceId) return; // evita spoofing de outro dispositivo
      this.lastSeen.set(deviceId, Date.now());
      this.setPresence(deviceId, true, 'telemetry');
      this.hooks.telemetry(t.value);
    } else if (channel === 'status') {
      const s = validateDeviceStatus(json.value);
      if (!s.ok) return;
      if (s.value.online) this.lastSeen.set(deviceId, Date.now());
      this.setPresence(deviceId, s.value.online, 'status'); // LWT do Arduino chega aqui com online:false
    } else if (channel === 'ack') {
      const ack = validateAck(json.value);
      if (!ack.ok || ack.value.deviceId !== deviceId) return;
      const p = this.pending.get(ack.value.id);
      if (!p || p.deviceId !== deviceId) return;
      clearTimeout(p.timer);
      this.pending.delete(ack.value.id);
      p.resolve(ack.value);
    }
  }

  async send(msg: CommandMessage): Promise<AckMessage> {
    if (!this.client.isConnected()) throw new Error('Broker MQTT desconectado.');
    const ackPromise = new Promise<AckMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(msg.id);
        reject(new Error('O dispositivo não confirmou o comando (timeout).'));
      }, ACK_TIMEOUT_MS);
      this.pending.set(msg.id, { resolve, reject, timer, deviceId: msg.deviceId });
    });
    try {
      await this.client.publish(topics.command(msg.deviceId), encodeCommand(msg), { qos: 1 });
    } catch (err) {
      const p = this.pending.get(msg.id);
      if (p) clearTimeout(p.timer);
      this.pending.delete(msg.id);
      ackPromise.catch(() => undefined);
      throw err;
    }
    return ackPromise;
  }
}

// ======================= Bridge =======================
class HardwareBridge {
  private state: ConnectionState = { mode: 'simulation', status: 'idle', attempt: 0, detail: null };
  private backend: Backend | null = null;
  private generation = 0;
  private readonly registry = new Map<string, { slots: BagSlot[]; online: boolean }>();
  private readonly stateListeners = new Set<(s: ConnectionState) => void>();
  private readonly telemetryListeners = new Set<(t: TelemetryMessage) => void>();
  private readonly presenceListeners = new Set<(e: PresenceEvent) => void>();

  getState(): ConnectionState {
    return this.state;
  }

  subscribeState(cb: (s: ConnectionState) => void): () => void {
    this.stateListeners.add(cb);
    return () => void this.stateListeners.delete(cb);
  }

  subscribeTelemetry(cb: (t: TelemetryMessage) => void): () => void {
    this.telemetryListeners.add(cb);
    return () => void this.telemetryListeners.delete(cb);
  }

  subscribePresence(cb: (e: PresenceEvent) => void): () => void {
    this.presenceListeners.add(cb);
    return () => void this.presenceListeners.delete(cb);
  }

  /** (Re)configura o backend. Chamar de novo com outro `mode` alterna simulação <-> hardware. */
  configure(cfg: BridgeConfig): void {
    this.stop();
    const gen = this.generation;
    const hooks: Hooks = {
      telemetry: (t) => gen === this.generation && this.telemetryListeners.forEach((l) => l(t)),
      presence: (e) => gen === this.generation && this.presenceListeners.forEach((l) => l(e)),
      connection: (patch) => {
        if (gen !== this.generation) return;
        this.setState({ ...patch });
      },
    };
    this.setState({ mode: cfg.mode, status: cfg.mode === 'hardware' ? 'connecting' : 'simulating', attempt: 0, detail: null });
    const backend: Backend = cfg.mode === 'hardware' ? new MqttBackend(cfg, hooks) : new SimulatorBackend(hooks);
    this.backend = backend;
    backend.start();
    this.registry.forEach((v, id) => backend.sync(id, v.slots, v.online));
  }

  stop(): void {
    this.generation += 1;
    this.backend?.stop();
    this.backend = null;
    this.setState({ status: 'idle', attempt: 0, detail: null });
  }

  /** Informa ao simulador o estado atual de um suporte (no hardware real é ignorado). */
  syncDevice(deviceId: string, slots: BagSlot[], online: boolean): void {
    this.registry.set(deviceId, { slots, online });
    this.backend?.sync(deviceId, slots, online);
  }

  send(msg: CommandMessage): Promise<AckMessage> {
    if (!this.backend) return Promise.reject(new Error('Comunicação com os dispositivos não iniciada.'));
    return this.backend.send(msg);
  }

  private setState(patch: Partial<ConnectionState>) {
    this.state = { ...this.state, ...patch };
    this.stateListeners.forEach((l) => l(this.state));
  }
}

export const hardwareBridge = new HardwareBridge();
