/**
 * Cliente MQTT sobre WebSocket seguro (wss://) com reconexão automática por backoff exponencial
 * (com jitter). A cada tentativa as credenciais são relidas, então um JWT renovado é usado na
 * reconexão. Last Will da central publicado em volum/central/status.
 */
import { connect, type IClientOptions, type MqttClient } from 'mqtt';

export type MqttStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'error';

export interface MqttStatusInfo {
  attempt: number;
  nextRetryMs?: number;
  error?: string;
}

export interface MqttOptions {
  url: string;
  clientId: string;
  getCredentials?: () => { username?: string; password?: string };
  keepaliveSec?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  will?: { topic: string; payload: string; retain?: boolean };
}

export function backoffDelay(
  attempt: number,
  baseMs: number,
  maxMs: number,
  random: () => number = Math.random
): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  const jitter = exp * 0.25 * (random() * 2 - 1);
  return Math.round(Math.max(baseMs, Math.min(maxMs, exp + jitter)));
}

const MAX_PAYLOAD_CHARS = 16384;

export class VolumMqttClient {
  private client: MqttClient | null = null;
  private status: MqttStatus = 'idle';
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private manualClose = false;
  private lastError: string | undefined;
  private readonly subs = new Set<string>();
  private readonly statusListeners = new Set<(s: MqttStatus, info: MqttStatusInfo) => void>();
  private readonly messageListeners = new Set<(topic: string, payload: string) => void>();
  private readonly connectListeners = new Set<() => void>();

  constructor(private readonly opts: MqttOptions) {}

  getStatus(): MqttStatus {
    return this.status;
  }

  isConnected(): boolean {
    return this.status === 'connected' && Boolean(this.client?.connected);
  }

  onStatus(cb: (s: MqttStatus, info: MqttStatusInfo) => void): () => void {
    this.statusListeners.add(cb);
    return () => void this.statusListeners.delete(cb);
  }

  onMessage(cb: (topic: string, payload: string) => void): () => void {
    this.messageListeners.add(cb);
    return () => void this.messageListeners.delete(cb);
  }

  onConnect(cb: () => void): () => void {
    this.connectListeners.add(cb);
    return () => void this.connectListeners.delete(cb);
  }

  start(): void {
    this.manualClose = false;
    this.attempt = 0;
    this.open();
  }

  stop(): void {
    this.manualClose = true;
    this.clearRetry();
    const c = this.client;
    this.client = null;
    c?.end(true);
    this.setStatus('disconnected', { attempt: 0 });
  }

  subscribe(topics: string[]): void {
    topics.forEach((t) => this.subs.add(t));
    if (this.isConnected()) this.client?.subscribe(topics, { qos: 1 });
  }

  publish(topic: string, payload: string, opts: { qos?: 0 | 1; retain?: boolean } = {}): Promise<void> {
    return new Promise((resolve, reject) => {
      const c = this.client;
      if (!c || !this.isConnected()) {
        reject(new Error('Broker MQTT desconectado.'));
        return;
      }
      c.publish(topic, payload, { qos: opts.qos ?? 1, retain: opts.retain ?? false }, (err) =>
        err ? reject(new Error('Falha ao publicar no broker.')) : resolve()
      );
    });
  }

  // ---------- internos ----------
  private setStatus(status: MqttStatus, info: MqttStatusInfo) {
    this.status = status;
    this.statusListeners.forEach((l) => l(status, info));
  }

  private clearRetry() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private open() {
    this.clearRetry();
    this.client?.end(true);
    this.setStatus(this.attempt === 0 ? 'connecting' : 'reconnecting', { attempt: this.attempt });

    const cred = this.opts.getCredentials?.() ?? {};
    const options: IClientOptions = {
      clientId: this.opts.clientId,
      username: cred.username,
      password: cred.password,
      keepalive: this.opts.keepaliveSec ?? 30,
      reconnectPeriod: 0, // a reconexão é nossa (backoff exponencial)
      connectTimeout: 10_000,
      clean: true,
      will: this.opts.will
        ? { topic: this.opts.will.topic, payload: this.opts.will.payload, qos: 1, retain: this.opts.will.retain ?? true }
        : undefined,
    };

    let client: MqttClient;
    try {
      client = connect(this.opts.url, options);
    } catch {
      this.lastError = 'URL do broker inválida.';
      this.scheduleReconnect();
      return;
    }
    this.client = client;

    client.on('connect', () => {
      if (this.client !== client) return;
      this.attempt = 0;
      this.lastError = undefined;
      this.setStatus('connected', { attempt: 0 });
      if (this.subs.size) client.subscribe(Array.from(this.subs), { qos: 1 });
      this.connectListeners.forEach((l) => l());
    });

    client.on('message', (topic, payload) => {
      if (this.client !== client || payload.length > MAX_PAYLOAD_CHARS) return;
      const text = payload.toString('utf8');
      this.messageListeners.forEach((l) => l(topic, text));
    });

    client.on('error', () => {
      this.lastError = 'Falha na conexão com o broker.';
    });

    client.on('close', () => {
      if (this.client !== client) return;
      this.client = null;
      if (this.manualClose) return;
      this.scheduleReconnect();
    });
  }

  private scheduleReconnect() {
    this.attempt += 1;
    const delay = backoffDelay(this.attempt, this.opts.baseDelayMs ?? 1000, this.opts.maxDelayMs ?? 30_000);
    this.setStatus('reconnecting', { attempt: this.attempt, nextRetryMs: delay, error: this.lastError });
    this.clearRetry();
    this.retryTimer = setTimeout(() => this.open(), delay);
  }
}
