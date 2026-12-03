/**
 * Proteção de comandos ao Arduino:
 *  - validação de faixa (validators)
 *  - idempotência: comando idêntico ao anterior do mesmo dispositivo dentro da janela é descartado
 *  - rate limiting por dispositivo
 *  - confirmação obrigatória para comandos de risco
 *  - id único por comando (correlationId do ACK)
 */
import {
  PROTOCOL_VERSION,
  describeCommand,
  isCriticalCommand,
  type AckMessage,
  type CommandMessage,
  type CommandPayload,
} from '../services/iot/arduinoProtocol';
import { randomId, stableStringify } from './hash';
import { validateCommandPayload } from './validators';

export type GuardResult =
  | { status: 'sent'; ack: AckMessage; commandId: string }
  | { status: 'duplicate' }
  | { status: 'rate_limited'; retryAfterMs: number }
  | { status: 'cancelled' }
  | { status: 'denied'; reason: string }
  | { status: 'failed'; reason: string; commandId?: string };

export interface GuardContext {
  userId: string;
  /** Obrigatório para comandos de risco; deve resolver true somente após confirmação do operador. */
  confirm?: (summary: string) => Promise<boolean>;
}

export interface GuardOptions {
  send: (msg: CommandMessage) => Promise<AckMessage>;
  dedupeWindowMs?: number;
  maxPerWindow?: number;
  windowMs?: number;
  now?: () => number;
}

export class CommandGuard {
  private readonly send: GuardOptions['send'];
  private readonly dedupeWindowMs: number;
  private readonly maxPerWindow: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly lastByDevice = new Map<string, { key: string; at: number }>();
  private readonly inflight = new Set<string>();
  private readonly history = new Map<string, number[]>();

  constructor(opts: GuardOptions) {
    this.send = opts.send;
    this.dedupeWindowMs = opts.dedupeWindowMs ?? 2000;
    this.maxPerWindow = opts.maxPerWindow ?? 10;
    this.windowMs = opts.windowMs ?? 10000;
    this.now = opts.now ?? Date.now;
  }

  async execute(deviceId: string, payload: CommandPayload, ctx: GuardContext): Promise<GuardResult> {
    const valid = validateCommandPayload(payload);
    if (!valid.ok) return { status: 'denied', reason: valid.error };

    const key = `${deviceId}|${stableStringify(payload)}`;
    if (this.inflight.has(key)) return { status: 'duplicate' };

    const last = this.lastByDevice.get(deviceId);
    if (last && last.key === key && this.now() - last.at < this.dedupeWindowMs) return { status: 'duplicate' };

    const t = this.now();
    const recent = (this.history.get(deviceId) ?? []).filter((x) => t - x < this.windowMs);
    if (recent.length >= this.maxPerWindow) {
      return { status: 'rate_limited', retryAfterMs: this.windowMs - (t - recent[0]) };
    }

    this.inflight.add(key); // bloqueia cliques duplos enquanto o diálogo/ACK estiver pendente
    try {
      if (isCriticalCommand(payload)) {
        if (!ctx.confirm) return { status: 'denied', reason: 'Comando crítico exige confirmação do operador.' };
        const confirmed = await ctx.confirm(describeCommand(deviceId, payload));
        if (!confirmed) return { status: 'cancelled' };
      }

      const sentAt = this.now();
      recent.push(sentAt);
      this.history.set(deviceId, recent);
      this.lastByDevice.set(deviceId, { key, at: sentAt });

      const msg = {
        ...payload,
        v: PROTOCOL_VERSION,
        id: randomId('cmd'),
        ts: new Date(sentAt).toISOString(),
        by: ctx.userId,
        deviceId,
      } as CommandMessage;

      try {
        const ack = await this.send(msg);
        return ack.status === 'ok'
          ? { status: 'sent', ack, commandId: msg.id }
          : { status: 'failed', reason: ack.reason ?? `Dispositivo respondeu "${ack.status}".`, commandId: msg.id };
      } catch (err) {
        return { status: 'failed', reason: err instanceof Error ? err.message : 'Falha ao enviar comando.', commandId: msg.id };
      }
    } finally {
      this.inflight.delete(key);
    }
  }
}
