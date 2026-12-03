import type { BagSlot } from '../types/domain';
import type { Permission } from '../security/rbac';

export type BagIntent =
  | { kind: 'add'; bag: BagSlot }
  | { kind: 'delete'; bag: BagSlot; slot: number }
  | { kind: 'setDuration'; bag: BagSlot; slot: number; minutes: number; previousMinutes: number }
  | { kind: 'replace'; bag: BagSlot; slot: number }
  | { kind: 'activate'; bag: BagSlot; slot: number };

/** Traduz a diferença entre duas listas de bolsas nas intenções do operador (uma por bolsa). */
export function classifyBagChange(prev: BagSlot[], next: BagSlot[]): BagIntent[] {
  const intents: BagIntent[] = [];

  next.forEach((bag, slot) => {
    const before = prev.find((b) => b.id === bag.id);
    if (!before) {
      intents.push({ kind: 'add', bag });
      return;
    }
    if (before.durationMinutes !== bag.durationMinutes) {
      intents.push({ kind: 'setDuration', bag, slot, minutes: bag.durationMinutes, previousMinutes: before.durationMinutes });
      return;
    }
    const refilled = bag.level === 100 && before.level < 100;
    if (refilled) {
      intents.push({ kind: 'replace', bag, slot });
      return;
    }
    const wasRunning = before.status === 'active' || before.status === 'low';
    const isRunning = bag.status === 'active' || bag.status === 'low';
    if (!wasRunning && isRunning) intents.push({ kind: 'activate', bag, slot });
  });

  prev.forEach((bag, slot) => {
    if (!next.some((b) => b.id === bag.id)) intents.push({ kind: 'delete', bag, slot });
  });

  return intents;
}

export function intentPermission(kind: BagIntent['kind']): Permission {
  switch (kind) {
    case 'add':
      return 'bags.add';
    case 'delete':
      return 'bags.delete';
    case 'setDuration':
      return 'bags.setDuration';
    case 'replace':
      return 'bags.replace';
    case 'activate':
      return 'bags.release';
  }
}
