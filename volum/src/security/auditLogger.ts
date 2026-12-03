/**
 * Trilha de auditoria clínica imutável e encadeada por hash (cada registro inclui o hash do anterior).
 * Qualquer alteração/remoção retroativa quebra a cadeia e é detectada por verifyAuditChain().
 */
import type { AuditEntity, AuditLog, Role } from '../types/domain';
import { sha256Hex, stableStringify, randomId } from './hash';
import { repositories } from '../repositories';

export interface AuditActor {
  userId: string;
  name: string;
  role: Role | null;
}

let actorProvider: () => AuditActor | null = () => null;

export function setAuditActorProvider(fn: () => AuditActor | null) {
  actorProvider = fn;
}

export interface AuditEntry {
  action: string;
  entity: AuditEntity;
  entityId?: string | null;
  deviceId?: string | null;
  before?: unknown;
  after?: unknown;
  result?: AuditLog['result'];
  /** Use quando a ação ocorre antes de existir sessão (ex.: tentativa de login). */
  actor?: AuditActor;
}

const GENESIS = '0'.repeat(64);
const SENSITIVE = /(pass|senha|token|secret|authorization)/i;

function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (depth > 6) return '[profundo]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE.test(k) ? '[omitido]' : redact(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string') return value.slice(0, 300);
  return value;
}

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    Object.values(obj as Record<string, unknown>).forEach(deepFreeze);
  }
  return obj;
}

function hashOf(entry: Omit<AuditLog, 'hash'>): string {
  return sha256Hex(`${entry.prevHash}|${stableStringify(entry)}`);
}

let tail: Promise<unknown> = Promise.resolve();

/** Registra uma ação. Nunca lança: falha de auditoria não pode derrubar a operação clínica. */
export function audit(entry: AuditEntry): Promise<AuditLog | null> {
  const run = async (): Promise<AuditLog | null> => {
    try {
      const actor = entry.actor ?? actorProvider() ?? { userId: 'anonimo', name: 'Não autenticado', role: null };
      const all = await repositories.audit.findAll();
      const last = all[all.length - 1];
      const base: Omit<AuditLog, 'hash'> = {
        id: randomId('aud'),
        seq: (last?.seq ?? 0) + 1,
        at: new Date().toISOString(),
        userId: actor.userId,
        userName: actor.name,
        role: actor.role,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        deviceId: entry.deviceId ?? null,
        result: entry.result ?? 'success',
        before: redact(entry.before),
        after: redact(entry.after),
        prevHash: last?.hash ?? GENESIS,
      };
      const log = deepFreeze({ ...base, hash: hashOf(base) });
      await repositories.audit.create(log);
      return log;
    } catch {
      return null;
    }
  };
  const next = tail.then(run, run);
  tail = next;
  return next;
}

export async function verifyAuditChain(): Promise<{ valid: boolean; checked: number; brokenAtSeq?: number }> {
  const all = await repositories.audit.findAll();
  let prev = GENESIS;
  for (const log of all) {
    const { hash, ...rest } = log;
    if (log.prevHash !== prev || hashOf(rest) !== hash) {
      return { valid: false, checked: all.length, brokenAtSeq: log.seq };
    }
    prev = hash;
  }
  return { valid: true, checked: all.length };
}
