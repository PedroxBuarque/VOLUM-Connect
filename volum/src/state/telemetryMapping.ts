import type { BagSlot, BagStatus } from '../types/domain';
import type { TelemetryMessage } from '../services/iot/arduinoProtocol';

export interface Thresholds {
  lowLevelPercent: number;
  lowRemainingMinutes: number;
}

/** Aplica a telemetria de um suporte (slots 0..5) às bolsas exibidas na interface. */
export function applyTelemetryToBags(
  bags: BagSlot[],
  t: TelemetryMessage,
  th: Thresholds
): { next: BagSlot[]; finished: BagSlot[]; changed: boolean } {
  let changed = false;
  const next = bags.map((bag, idx) => {
    const sample = t.slots.find((s) => s.slot === idx);
    if (!sample) return bag;

    const empty = sample.levelPercent <= 0.05;
    const level = empty ? 0 : Math.max(1, Math.round(sample.levelPercent));
    const remainingSeconds = empty ? 0 : Math.round((sample.levelPercent / 100) * bag.durationMinutes * 60);
    const isActive = t.activeSlot !== null ? t.activeSlot === idx : bag.status === 'active' || bag.status === 'low';

    let status: BagStatus;
    if (empty) status = 'empty';
    else if (!isActive) status = 'queued';
    else status = level <= th.lowLevelPercent || remainingSeconds / 60 <= th.lowRemainingMinutes ? 'low' : 'active';

    if (bag.level === level && bag.status === status && bag.remainingSeconds === remainingSeconds) return bag;
    changed = true;
    return { ...bag, level, remainingSeconds, status };
  });

  const finished = changed ? next.filter((b, i) => b !== bags[i] && b.status === 'empty' && bags[i].status !== 'empty') : [];
  return { next: changed ? next : bags, finished, changed };
}
